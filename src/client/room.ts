import { batch, computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import {
  CLOSE_FULL, CLOSE_KICKED, CLOSE_REMOVED, CLOSE_REPLACED, CLOSE_SIGNED_OUT,
  TEXT_CHANNEL, isDm, type Account, type Banner, type ChatMessage, type IceServer, type Layer, type Peer, type Ranking, type ServerMessage, type TableView, type Tag, type UsageStatus,
} from "../shared/protocol";
import { actorOf } from "../shared/powers";
import { findMentions } from "../shared/mentions";
import { arrivals, chime, fanfare, muteClick, ping, hotkeyFrom, muteHotkey, prepareAvatar, sameHotkey, typingKey } from "./people";
import { ChatClient } from "./chat";
import { desktop, globalHotkey } from "./desktop";
import { AudioSourceError, Publisher } from "./publisher";
import { describe, report } from "./report";
import type { Settings } from "./quality";
import { Socket } from "./socket";
import { Voice } from "./voice";
import { Watcher } from "./watcher";

/** Tempo que uma tela aberta espera a transmissão voltar antes de sumir. */
const GONE_GRACE = 20_000;
/** Aba escondida por mais que isso deixa de receber telas sem áudio. */
const HIDDEN_GRACE = 10_000;
/** De quanto em quanto tempo o navegador informa à sala o vídeo que recebeu (o teste encurta). */
const METER_EVERY = (globalThis as { meterEvery?: number }).meterEvery ?? 60_000;

export class RoomClient {
  readonly status = signal<"joining" | "open" | "reconnecting" | "closed">("joining");
  readonly closedReason = signal("");
  /** A sala fechou porque a sessão acabou: a tela volta para o login. */
  readonly signedOut = signal(false);
  readonly notice = signal("");
  /** Aviso que não impede nada, como a tela ter saído sem som. */
  readonly warning = signal("");
  /** Mensagem que acabou de marcar você e ainda não virou aviso na tela. */
  readonly mention = signal<ChatMessage | null>(null);
  /** O som não abriu: `system` é o som do sistema recusado pelo computador, `device` a entrada escolhida. */
  readonly audioFailed = signal<{ kind: "system" | "device"; settings: Settings } | null>(null);
  readonly me = signal("");
  readonly peers = signal<Peer[]>([]);
  readonly watchers = signal<ReadonlyMap<string, Watcher>>(new Map());
  readonly sharing = signal<"off" | "starting" | "live">("off");
  /** Quem está vendo a minha tela. */
  readonly viewers = computed(() => this.peers.value.filter((p) => this.me.value in p.watching));
  /** Tráfego do mês na franquia da Cloudflare. */
  readonly usage = signal<UsageStatus | null>(null);
  publisher: Publisher | null = null;
  readonly voice: Voice;
  readonly chat: ChatClient;
  /** Tags da sala e de quem é cada uma (chave: id da conta). */
  readonly tags = signal<{ tags: Tag[]; assigned: Record<string, number[]> }>({ tags: [], assigned: {} });
  readonly banner = signal<Banner>({ current: null, queued: 0 });
  /** A mesa do Cassino e o ranking da temporada, como a sala mandou por último. */
  readonly casino = signal<TableView | null>(null);
  readonly ranking = signal<Ranking | null>(null);
  /** Todas as contas do grupo, com e sem login. */
  readonly accounts = signal<Account[]>([]);
  readonly account: ReadonlySignal<Account>;
  /** O que eu posso fazer, pelos meus cargos. */
  readonly actor = computed(() => actorOf(this.tags.value.tags, this.tags.value.assigned, this.me.value));
  /** O primeiro estado depois de entrar não toca som: ninguém chegou, eu é que cheguei. */
  private quiet = true;
  /** Já recebeu o banner ao entrar; os próximos avisos tocam a trombeta. */
  private bannerSeen = false;

  private iceServers: IceServer[] = [];
  private gone = new Map<string, number>();
  private hiddenTimer = 0;
  private suspended = false;
  private socket: Socket;
  private meterTimer: number;
  private counted = new WeakMap<RTCPeerConnection, number>();
  private unreported = 0;

  constructor(me: Account) {
    this.me.value = me.id;
    this.accounts.value = [me];
    this.account = computed(() => this.accounts.value.find((a) => a.id === this.me.value) ?? me);
    const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/room`;
    this.socket = new Socket(url, { t: "hello" }, {
      message: (m) => this.receive(m),
      closed: (code) => this.disconnected(code),
    });
    this.chat = new ChatClient({
      request: this.socket.request, me: () => this.me.value,
      accounts: () => this.accounts.value, onMention: (m) => this.mentioned(m),
    });
    this.voice = new Voice({
      request: this.socket.request,
      ice: () => this.iceServers,
      me: () => this.me.value,
      peers: () => this.peers.value,
      silenced: () => this.account.value.silenced,
      jailLeft: () => (this.account.value.jailed ? Math.max(0, this.account.value.jailedUntil - Date.now()) : 0),
      notice: (text) => (this.notice.value = text),
    });
    document.addEventListener("visibilitychange", this.visibility);
    document.addEventListener("keydown", this.hotkey);
    // No app para Windows o atalho vem do sistema, mesmo com o jogo em foco.
    this.offDesktop = desktop?.onHotkey(() => this.toggleMute()) ?? null;
    // A bandeja do app acompanha as menções e mensagens privadas não lidas e o microfone.
    this.offTray = desktop?.setTray ? effect(() => desktop!.setTray!({
      attention: this.chat.attention.value,
      muted: this.voice.channel.value ? this.voice.muted.value : null,
    })) : null;
    this.meterTimer = window.setInterval(() => void this.meter(), METER_EVERY);
  }

  leave() {
    document.removeEventListener("visibilitychange", this.visibility);
    document.removeEventListener("keydown", this.hotkey);
    this.offDesktop?.();
    this.offTray?.();
    desktop?.setTray?.({ attention: 0, muted: null });
    clearInterval(this.meterTimer);
    this.voice.leave();
    clearTimeout(this.hiddenTimer);
    this.gone.forEach(clearTimeout);
    this.watchers.value.forEach((w) => w.release());
    this.publisher?.stop();
    this.publisher = null;
    this.socket.close();
  }

  async share(settings: Settings) {
    if (this.sharing.value !== "off") return;
    if (this.account.value.jailed) return void (this.notice.value = "Na prisão não dá para compartilhar a tela.");
    this.sharing.value = "starting";
    this.notice.value = "";
    const started = performance.now();
    report("share:start", { ...settings });
    try {
      const publisher = await Publisher.capture(
        settings,
        {
          publish: (args) => this.socket.request("publish", args),
          live: () => this.socket.request("live", {}),
        },
        { ended: () => this.stopSharing(), lost: () => void this.republish() },
      );
      const v = publisher.video.getSettings();
      report("share:captured", {
        surface: v.displaySurface, width: v.width, height: v.height, fps: v.frameRate,
        audioTracks: publisher.stream.getAudioTracks().map((t) => ({ label: t.label, state: t.readyState, ...t.getSettings() })),
        ms: Math.round(performance.now() - started),
      });
      if (this.status.value === "closed") return publisher.stop();
      this.publisher = publisher;
      if (settings.audio && !publisher.hasAudio) {
        this.warning.value = noAudioTip(publisher.video.getSettings().displaySurface);
      }
    } catch (e) {
      this.sharing.value = "off";
      report("share:capture-error", {
        ...describe(e), ms: Math.round(performance.now() - started), plainAudio: !!settings.plainAudio,
        os: await platformVersion(),
        // Quais saídas de som existem e qual é a padrão: ajuda a achar por que o sistema recusou o som.
        outputs: await navigator.mediaDevices.enumerateDevices()
          .then((all) => all.filter((d) => d.kind === "audiooutput").map((d) => `${d.deviceId === "default" ? "[padrão] " : d.deviceId === "communications" ? "[comunicação] " : ""}${d.label}`))
          .catch(() => []),
      });
      // NotAllowedError é a pessoa fechando o seletor; não é um problema a relatar. No app para Windows,
      // cancelar o seletor próprio chega como AbortError com esta mensagem.
      if (e instanceof DOMException && e.name === "NotAllowedError") return;
      if (desktop && e instanceof DOMException && e.name === "AbortError" && /capture constraints/i.test(e.message)) return;
      // No Windows, o som do sistema falha com programas de áudio virtuais ou dispositivos em modo exclusivo,
      // e o navegador cancela a captura inteira junto.
      if (e instanceof AudioSourceError) {
        this.audioFailed.value = { kind: "device", settings };
        return;
      }
      if (e instanceof DOMException && e.name === "NotReadableError" && settings.audio) {
        this.audioFailed.value = { kind: "system", settings };
        return;
      }
      // O Opera recusa capturar de novo uma guia que já foi compartilhada, até ela ser recarregada.
      if (e instanceof DOMException && e.name === "InvalidStateError") {
        this.notice.value = recaptureTip(navigator.userAgent.includes("OPR/"));
        return;
      }
      this.fail("Não foi possível capturar a tela", e);
      return;
    }
    await this.republish();
  }

  get request() {
    return this.socket.request;
  }

  avatarUrl(hash: string) {
    return `/api/avatars/${hash}`;
  }

  /** Conta pelo id (as mensagens e reações guardam o id). */
  accountOf(id: string) {
    return this.accounts.value.find((a) => a.id === id) ?? null;
  }

  /** Troca (ou tira, com null) a minha foto de perfil. */
  async setAvatar(file: File | null) {
    if (!file) {
      await this.request("profile", { avatar: null });
      return;
    }
    const blob = await prepareAvatar(file);
    const res = await fetch("/api/avatars", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !body.id) throw new Error(body.error ?? "Não foi possível enviar a foto");
    await this.request("profile", { avatar: body.id });
  }

  private offDesktop: (() => void) | null = null;
  private offTray: (() => void) | null = null;

  /** Texto da mensagem com as marcações pelo apelido atual (`@heitorschleder` vira `@Heitor`), para avisos. */
  readable(text: string) {
    let out = "";
    let at = 0;
    for (const m of findMentions(text, this.accounts.value)) {
      out += `${text.slice(at, m.start)}@${this.accountOf(m.account)?.nick ?? text.slice(m.start + 1, m.end)}`;
      at = m.end;
    }
    return out + text.slice(at);
  }

  /** Alguém marcou você: som próprio, aviso na tela e, com a janela fora de foco, notificação do sistema. */
  private mentioned(m: ChatMessage) {
    const looking = this.chat.open.value === m.channel && document.hasFocus();
    // Conversa privada aberta e à vista: a mensagem já está na tela, sem som nem aviso.
    if (looking && isDm(m.channel)) return;
    ping();
    if (!looking) this.mention.value = m;
    if (document.hasFocus() || typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const who = this.accountOf(m.author)?.nick ?? m.nick;
    const where = m.channel === TEXT_CHANNEL ? `#${m.channel}` : `chat de ${m.channel}`;
    try {
      const n = new Notification(isDm(m.channel) ? `Mensagem privada de ${who}` : `${who} marcou você em ${where}`, {
        body: this.readable(m.text) || "Enviou um arquivo", icon: "/icon-64.png", tag: `marcacao-${m.id}`,
      });
      n.onclick = () => {
        window.focus();
        this.chat.show(m.channel);
        n.close();
      };
    } catch {
      // Navegador sem notificação de página (alguns celulares): fica o aviso na tela.
    }
  }

  /** A pessoa muta ou desmuta (botão ou atalho): o clique de confirmação toca só para ela. */
  toggleMute() {
    if (!this.voice.channel.value || this.account.value.silenced) return;
    this.voice.setMuted(!this.voice.muted.value);
    muteClick(this.voice.muted.value);
  }

  private hotkey = (e: KeyboardEvent) => {
    // Com o atalho global ligado, o sistema já entrega a tecla; contar aqui de novo desfaria o toque.
    if (globalHotkey.value === "on") return;
    const key = muteHotkey.value;
    const pressed = hotkeyFrom(e);
    if (!key || !pressed || e.repeat || !sameHotkey(key, pressed) || !this.voice.channel.value) return;
    if (this.account.value.silenced) return;
    // Uma letra sozinha não vale enquanto a pessoa digita no chat.
    const t = e.target as HTMLElement | null;
    if (typingKey(key) && t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    e.preventDefault();
    this.toggleMute();
  };

  stopSharing() {
    if (!this.publisher) return;
    this.publisher.stop();
    this.publisher = null;
    this.sharing.value = "off";
    void this.socket.request("unpublish", {}).catch(() => {});
  }

  async updateShare(settings: Settings) {
    try {
      await this.publisher?.update(settings);
    } catch (e) {
      this.fail("Não foi possível trocar a qualidade", e);
    }
  }

  watch(peer: string) {
    if (this.watchers.value.has(peer)) return;
    const w = new Watcher(peer, this.socket.request, () => this.iceServers);
    this.watchers.value = new Map(this.watchers.value).set(peer, w);
    this.reconcile();
  }

  unwatch(peer: string) {
    const w = this.watchers.value.get(peer);
    if (!w) return;
    w.close();
    clearTimeout(this.gone.get(peer));
    this.gone.delete(peer);
    const next = new Map(this.watchers.value);
    next.delete(peer);
    this.watchers.value = next;
  }

  retry(peer: string) {
    const share = this.peers.value.find((p) => p.id === peer)?.share;
    if (share) this.watchers.value.get(peer)?.open(share.id);
  }

  private publishRun = 0;

  /** Publica a captura atual. Uma chamada nova cancela as tentativas da anterior. */
  private async republish(attempt = 0, run = ++this.publishRun): Promise<void> {
    const p = this.publisher;
    if (!p || this.status.value !== "open") return;
    this.sharing.value = "starting";
    try {
      await p.connect(this.iceServers);
      if (this.publisher === p && run === this.publishRun) {
        this.sharing.value = "live";
        report("share:live", { attempt });
      }
    } catch (e) {
      report("share:publish-error", { ...describe(e), attempt });
      // Se a sala caiu, o próximo "welcome" publica de novo.
      if (this.publisher !== p || run !== this.publishRun || this.status.value !== "open") return;
      if (attempt >= 3) {
        this.stopSharing();
        return this.fail("Não foi possível transmitir a tela", e);
      }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      if (this.publisher === p && run === this.publishRun) return this.republish(attempt + 1, run);
    }
  }

  private receive(msg: ServerMessage) {
    if (msg.t === "welcome") {
      batch(() => {
        this.iceServers = msg.iceServers;
        this.usage.value = msg.usage;
        this.voice.idleMinutes = msg.voiceIdleMinutes;
        this.me.value = msg.id;
        this.status.value = "open";
      });
      void this.republish();
      this.voice.resume();
      this.reconcile();
    } else if (msg.t === "chat" || msg.t === "unchat" || msg.t === "react" || msg.t === "edit") {
      this.chat.receive(msg);
    } else if (msg.t === "accounts") {
      this.accounts.value = msg.accounts;
      // Silenciado pela moderação: o microfone desliga e fica travado.
      if (this.account.value.silenced && !this.voice.muted.value) this.voice.setMuted(true);
      this.voice.reconcile();
    } else if (msg.t === "moved" && msg.released) {
      // Saiu da prisão. A conta (com jailed false) chega antes, então já pode entrar na voz.
      this.notice.value = msg.channel ? `Você saiu da prisão e voltou para ${msg.channel}.` : "Você saiu da prisão. Entre no canal de voz que quiser.";
      if (msg.channel) void this.voice.join(msg.channel);
    } else if (msg.t === "moved") {
      this.voice.movedTo(msg.channel);
      this.notice.value = msg.jail ? "Você foi mandado para a prisão: lá não tem canal de voz nem como começar a compartilhar a tela."
        : msg.channel ? "" : "Você foi tirado do canal de voz.";
    } else if (msg.t === "tags") {
      this.tags.value = { tags: msg.tags, assigned: msg.assigned };
    } else if (msg.t === "casino") {
      batch(() => {
        this.casino.value = msg.table;
        this.ranking.value = msg.ranking;
      });
    } else if (msg.t === "banner") {
      // Trombeta só para aviso que entra no ar com a pessoa já na sala, não para o que já estava.
      const id = msg.banner.current?.id;
      if (id && this.bannerSeen && id !== this.banner.value.current?.id) fanfare();
      this.bannerSeen = true;
      this.banner.value = msg.banner;
    } else if (msg.t === "state") {
      const before = this.peers.value;
      this.peers.value = msg.peers;
      if (this.quiet) this.quiet = false;
      else {
        const sound = arrivals(before, msg.peers, this.me.value);
        if (sound) chime(sound);
      }
      if (this.status.value !== "open") return;
      this.publisher?.setWatched(new Set(this.viewers.value.map((p): Layer => p.watching[this.me.value]!)));
      this.reconcile();
      this.voice.reconcile();
    }
  }

  private disconnected(code?: number) {
    if (code === undefined) {
      this.status.value = "reconnecting";
      // A sala manda o estado antes das boas-vindas; esse primeiro estado não toca som.
      this.quiet = true;
      // A sala esquece as conexões de quem caiu; ao voltar, tudo é reaberto.
      this.watchers.value.forEach((w) => w.release());
      this.voice.suspend();
      return;
    }
    this.leave();
    this.status.value = "closed";
    this.signedOut.value = code === CLOSE_KICKED || code === CLOSE_REMOVED || code === CLOSE_SIGNED_OUT;
    this.closedReason.value =
      code === CLOSE_FULL ? "A sala está cheia. Tente de novo quando alguém sair."
      : code === CLOSE_KICKED ? "Você foi tirado da sala. Entre de novo para voltar."
      : code === CLOSE_REMOVED ? "Sua conta foi removida."
      : code === CLOSE_SIGNED_OUT ? "Sua sessão terminou. Entre de novo."
      : code === CLOSE_REPLACED ? "Você abriu a sala em outra aba ou aparelho. Esta aqui foi fechada."
      : "A sala recusou a conexão. Recarregue a página e tente de novo.";
  }

  /** Aproxima as telas abertas do que a sala está transmitindo agora. */
  private reconcile() {
    if (this.status.value !== "open") return;
    for (const [peer, w] of this.watchers.value) {
      const share = this.peers.value.find((p) => p.id === peer)?.share;
      if (share) {
        if (this.suspended && !share.audio) continue;
        clearTimeout(this.gone.get(peer));
        this.gone.delete(peer);
        if (w.shareId !== share.id) w.open(share.id);
      } else if (!this.gone.has(peer)) {
        w.release();
        w.status.value = "connecting";
        this.gone.set(peer, window.setTimeout(() => this.unwatch(peer), GONE_GRACE));
      }
    }
  }

  /**
   * Soma o que chegou por cada tela aberta desde a última leitura e informa a
   * sala, que mantém o total do mês. Se a sala estiver fora do ar, o valor
   * espera o próximo relatório.
   */
  private async meter() {
    const receiving = [...this.watchers.value.values(), ...this.voice.listeners.values()];
    for (const w of receiving) {
      const pc = w.pc;
      if (!pc) continue;
      let total = 0;
      try {
        for (const r of (await pc.getStats()).values()) {
          if (r.type === "inbound-rtp") total += (r.bytesReceived ?? 0) + (r.headerBytesReceived ?? 0);
        }
      } catch {
        continue;
      }
      this.unreported += Math.max(0, total - (this.counted.get(pc) ?? 0));
      this.counted.set(pc, total);
    }
    if (!this.unreported || this.status.value !== "open") return;
    const bytes = this.unreported;
    try {
      this.usage.value = await this.socket.request("usage", { bytes });
      this.unreported -= bytes;
    } catch {
      // Fica para o próximo relatório.
    }
  }

  private visibility = () => {
    clearTimeout(this.hiddenTimer);
    if (document.hidden) {
      this.hiddenTimer = window.setTimeout(() => {
        if (document.pictureInPictureElement) return;
        this.suspended = true;
        for (const [peer, w] of this.watchers.value) {
          if (!this.peers.value.find((p) => p.id === peer)?.share?.audio) w.suspend();
        }
      }, HIDDEN_GRACE);
    } else {
      const open = this.chat.open.value;
      if (open) this.chat.markRead(open);
    }
    if (!document.hidden && this.suspended) {
      this.suspended = false;
      this.reconcile();
    }
  };

  private fail(what: string, e: unknown) {
    console.error(what, e);
    report("fail", { what, ...describe(e) });
    this.notice.value = `${what}. ${e instanceof Error ? e.message : ""}`.trim();
  }
}

/** Por que a tela saiu sem som e o que fazer na próxima vez. */
export function noAudioTip(surface: string | undefined, chromium = "userAgentData" in navigator) {
  const start = "Sua tela está sendo transmitida, mas sem som";
  if (!chromium) return `${start}: este navegador não envia o som da tela. Para ter som, use o Chrome ou o Edge.`;
  if (surface === "window") {
    return `${start}: este navegador não enviou o som da janela. Para ter som, escolha a guia (se o jogo roda no navegador) ou a tela inteira, com "Compartilhar áudio do sistema" ligado.`;
  }
  if (surface === "monitor") {
    return `${start}. Na próxima vez, ligue "Compartilhar áudio do sistema" no seletor. Se a opção não aparecer, o sistema não libera esse som: compartilhe a guia.`;
  }
  return `${start}. Na próxima vez, ligue "Compartilhar áudio da guia" no seletor.`;
}

/** O que fazer quando o navegador recusa capturar a mesma guia outra vez. */
export function recaptureTip(opera: boolean) {
  return opera
    ? "O Opera não deixa compartilhar de novo uma guia que já foi compartilhada. Recarregue a guia do jogo (F5) e tente outra vez, ou escolha a tela inteira."
    : "O navegador recusou capturar essa tela. Se for uma guia que você já compartilhou, recarregue-a (F5) e tente outra vez.";
}

/** Versão do sistema (no Windows, 13 ou mais é o Windows 11). Só nos navegadores que informam. */
async function platformVersion() {
  const data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(h: string[]): Promise<Record<string, string>> } }).userAgentData;
  if (!data) return "";
  try {
    const v = await data.getHighEntropyValues(["platform", "platformVersion"]);
    return `${v.platform} ${v.platformVersion}`;
  } catch {
    return "";
  }
}
