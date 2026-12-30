import { DurableObject } from "cloudflare:workers";
import { klipyGif } from "./klipy";
import {
  AVATAR_ID, AVATAR_MAX, CLOSE_BAD_REQUEST, CLOSE_FULL, CLOSE_KICKED, CLOSE_REMOVED, CLOSE_REPLACED, CLOSE_SIGNED_OUT,
  FILE_ID, FILE_MAX, dmMembers, isDm, isEmoji, isChatChannel, isFileType, isLayer, isVoiceChannel,
  type Account, type ChatChannel, type ClientMessage, type Layer, type Op, type Peer, type Requests, type ServerMessage, type ShareInfo, type VoiceInfo,
} from "../shared/protocol";
import { POWERS, may } from "../shared/powers";
import { Accounts, SESSION_MS, sameSecret } from "./accounts";
import { Casino, type CasinoOp } from "./casino";
import { Chat } from "./chat";
import type { Env } from "./index";
import { People } from "./people";
import { Sfu } from "./sfu";
import { usage } from "./usage";

interface Share extends ShareInfo { session: string; live: boolean }
interface Watch { session: string; mid: string; share: string; layer: Layer }
interface Voice extends VoiceInfo { session: string; live: boolean }
/** Quem está conectado. Apelido, foto e silêncio vêm da conta. */
interface Member {
  id: string; share: Share | null; watches: Record<string, Watch>; voice?: Voice | null;
}

const MAX_MESSAGE = 64 * 1024;
const MAX_WATCHES = 12;
const COOKIE = "sessao";

/**
 * A sala do grupo. Quem está nela e o que transmite fica anexado aos próprios
 * WebSockets, e a sala hiberna entre mensagens. Contas, chat, tags e avisos
 * ficam no SQLite.
 */
export class Room extends DurableObject<Env> {
  private sfu = new Sfu(this.env);
  private chat: Chat;
  private people: People;
  private accounts: Accounts;
  private casino: Casino;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.chat = new Chat(ctx.storage.sql);
    this.people = new People(ctx.storage.sql);
    this.accounts = new Accounts(ctx.storage.sql);
    const turnMs = Number(env.CASINO_TURN_MS) || undefined;
    this.casino = new Casino(ctx.storage.sql, env.CASINO_SHOE, () => this.accounts.all(), { turnMs },
      (fn) => ctx.storage.transactionSync(fn));
  }

  /** O aviso do banner acabou (passa para o próximo da fila) ou venceu um prazo da mesa do Cassino. */
  override async alarm() {
    this.releaseDue();
    const wake = this.casino.wake();
    let failed = false;
    try {
      const { announce } = this.casino.tick(Date.now());
      for (const text of announce) this.people.postSystem(text);
    } catch (e) {
      // Um defeito na mesa não pode travar a fila do banner nem o alarme.
      console.error("Cassino: o tick do alarme falhou", e);
      failed = true;
    }
    await this.showBanner(failed);
    if (wake !== null && wake <= Date.now()) this.broadcastCasino();
  }

  /** `casinoFailed`: o tick acabou de falhar; a mesa tenta de novo daqui a pouco, sem o alarme disparar sem parar. */
  private async showBanner(casinoFailed = false) {
    const { banner, wake } = this.people.advance();
    let table = this.casino.wake();
    if (table !== null && casinoFailed) table = Math.max(table, Date.now() + 10_000);
    // O alarme é um só para o banner e para a mesa: vale o que vencer primeiro.
    const next = [wake, table, this.accounts.nextRelease()].filter((w): w is number => w !== null);
    if (next.length) await this.ctx.storage.setAlarm(Math.max(Date.now(), Math.min(...next)));
    for (const [ws] of this.members()) send(ws, { t: "banner", banner });
  }

  /**
   * Quem cumpriu os 15 s na prisão é solto e volta para o canal de voz em que estava
   * (o navegador entra nele ao receber o aviso). Quem não estava em nenhum só é solto.
   */
  private releaseDue() {
    const due = this.accounts.dueReleases();
    if (!due.length) return;
    for (const { id } of due) this.accounts.setJailed(id, false);
    // A conta nova vai antes do aviso: quem é solto já entra na voz ao recebê-lo.
    this.broadcastAccounts();
    for (const { id, from } of due) {
      const channel = from !== null && isVoiceChannel(from) ? from : null;
      for (const [target, m] of this.members()) {
        if (m.id === id) send(target, { t: "moved", channel, released: true });
      }
    }
    this.broadcast();
  }

  /** Acorda o alarme em `at`, se ele não já for disparar antes. */
  private async wakeBy(at: number) {
    const current = await this.ctx.storage.getAlarm();
    if (current === null || at < current) await this.ctx.storage.setAlarm(Math.max(Date.now(), at));
  }

  /** Depois de cada pedido do Cassino, mesmo recusado: anúncios no banner, a mesa para todos e o próximo prazo. */
  private async casinoChanged(announce: string[]) {
    for (const text of announce) this.people.postSystem(text);
    if (announce.length) await this.showBanner();
    else {
      const wake = this.casino.wake();
      const current = await this.ctx.storage.getAlarm();
      if (wake !== null && (current === null || wake < current)) await this.ctx.storage.setAlarm(Math.max(Date.now(), wake));
    }
    this.broadcastCasino();
  }

  /** Roda o pedido na mesa e avisa a sala do que mudou, inclusive se o tick antes do pedido já mexeu na mesa. */
  private async casinoDo(apply: () => { announce: string[] }) {
    let announce: string[] = [];
    try {
      announce = apply().announce;
    } finally {
      // Um pedido recusado ainda pode ter pago a rodada no tick: o anúncio não pode ficar para trás.
      await this.casinoChanged([...announce, ...this.casino.drain()]);
    }
    return {};
  }

  private casinoOp<K extends CasinoOp>(op: K) {
    return (ws: WebSocket, args: Requests[K]["in"]) =>
      this.casinoDo(() => this.casino.handle(op, member(ws)!.id, args, Date.now()));
  }

  override async fetch(request: Request) {
    const [, kind, id] = new URL(request.url).pathname.match(/^\/api\/(\w+)(?:\/([^/]+))?$/) ?? [];
    try {
      if (kind === "register") return await this.register(request);
      if (kind === "login") return await this.login(request);
    } catch (e) {
      return fail(400, e instanceof Error ? e.message : "Pedido inválido");
    }
    const token = cookie(request, COOKIE);
    if (kind === "logout") {
      if (token) await this.accounts.closeSession(token);
      return Response.json({}, { headers: { "Set-Cookie": `${COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0` } });
    }
    const session = token ? await this.accounts.session(token) : null;
    if (kind === "room") {
      const { 0: client, 1: server } = new WebSocketPair();
      if (!session) {
        // O navegador esconde o status HTTP de um WebSocket recusado; o código de fechamento ele mostra.
        server.accept();
        server.close(CLOSE_SIGNED_OUT, "sem sessão");
      } else {
        this.ctx.acceptWebSocket(server, [session.account.id]);
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    if (!session) return fail(401, "Entre na sua conta.");
    const renew = session.renew ? { "Set-Cookie": sessionCookie(token) } : undefined;
    if (kind === "me") return Response.json({ account: session.account }, { headers: renew });
    const me = session.account.id;
    if (kind === "avatars") return id ? this.avatar(id) : this.upload(request, me, true);
    if (kind === "files") return id ? this.download(id) : this.upload(request, me, false);
    if (kind === "gif") return klipyGif(new URL(request.url).searchParams.get("url"), this.env.KLIPY_API_KEY);
    return fail(404, "Não encontrado.");
  }

  private async register(request: Request) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const invite = this.env.DEV_ROOM_PASSWORD || this.env.ROOM_PASSWORD || "";
    if (typeof body?.invite !== "string" || !invite || !(await sameSecret(body.invite, invite))) {
      throw new Error("Código de convite incorreto.");
    }
    const account = await this.accounts.register(body.username, body.password, body.nick);
    return this.signedIn(account);
  }

  private async login(request: Request) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    return this.signedIn(await this.accounts.login(body?.username, body?.password));
  }

  private async signedIn(account: Account) {
    const admin = this.env.ADMIN_USERNAME?.trim().toLowerCase();
    if (admin && account.username === admin && !this.people.isAdmin(account.id)) {
      this.people.makeAdmin(account.id);
      this.broadcastTags();
    }
    this.broadcastAccounts();
    const token = await this.accounts.openSession(account.id);
    return Response.json({ account }, { headers: { "Set-Cookie": sessionCookie(token) } });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: ClientMessage;
    try {
      if (typeof raw !== "string" || raw.length > MAX_MESSAGE) throw 0;
      msg = JSON.parse(raw);
    } catch {
      return ws.close(CLOSE_BAD_REQUEST, "mensagem inválida");
    }
    if (msg.t === "hello") return this.join(ws);
    if (msg.t !== "req" || !member(ws)) return ws.close(CLOSE_BAD_REQUEST, "mensagem inválida");
    try {
      const handler = this.handlers[msg.op] as ((ws: WebSocket, args: unknown) => Promise<unknown>) | undefined;
      if (!handler) throw new Error("Operação desconhecida");
      send(ws, { t: "res", n: msg.n, data: await handler(ws, msg.args ?? {}) });
    } catch (e) {
      console.error(msg.op, e);
      send(ws, { t: "err", n: msg.n, error: e instanceof Error ? e.message : "Erro inesperado" });
    }
  }

  override async webSocketClose(ws: WebSocket) {
    await this.leave(ws);
  }

  override async webSocketError(ws: WebSocket) {
    await this.leave(ws);
  }

  private async join(ws: WebSocket) {
    if (member(ws)) return ws.close(CLOSE_BAD_REQUEST, "entrada inválida");
    // A conta foi presa ao WebSocket quando ele abriu, pelo cookie.
    const id = this.ctx.getTags(ws)[0];
    if (!id || !this.accounts.get(id)) return ws.close(CLOSE_SIGNED_OUT, "sem sessão");
    const others = this.members().filter(([s]) => s !== ws);
    const previous = others.filter(([, m]) => m.id === id);
    if (others.length - previous.length >= Number(this.env.MAX_PEERS || 20)) {
      return ws.close(CLOSE_FULL, "sala cheia");
    }
    for (const [old] of previous) {
      old.serializeAttachment(null);
      old.close(CLOSE_REPLACED, "substituída");
    }
    ws.serializeAttachment({ id, share: null, watches: {}, voice: null } satisfies Member);
    this.broadcast();
    const [iceServers, status] = await Promise.all([this.sfu.iceServers(), usage(this.env).status()]);
    send(ws, { t: "accounts", accounts: this.accounts.all() });
    send(ws, { t: "tags", ...this.people.tags() });
    send(ws, { t: "welcome", id, iceServers, usage: status, voiceIdleMinutes: Number(this.env.VOICE_IDLE_MINUTES) || 30 });
    send(ws, { t: "chat", replace: true, ...this.chat.recent(id) });
    send(ws, { t: "banner", banner: this.people.advance().banner });
    send(ws, this.casinoMessage());
  }

  /** Arquivo para o chat ou foto de perfil. */
  private async upload(request: Request, author: string, avatar: boolean) {
    const type = request.headers.get("Content-Type") ?? "";
    if (avatar) {
      if (Number(request.headers.get("Content-Length") ?? 0) > AVATAR_MAX) return fail(413, "A foto passa de 256 KB.");
      try {
        return Response.json({ id: await this.people.storeAvatar(type, await request.arrayBuffer()) });
      } catch (e) {
        return fail(400, e instanceof Error ? e.message : "Foto inválida");
      }
    }
    if (!isFileType(type)) return fail(415, "Esse tipo de arquivo não é aceito.");
    if (Number(request.headers.get("Content-Length") ?? 0) > FILE_MAX) return fail(413, "O arquivo passa de 10 MB.");
    const data = await request.arrayBuffer();
    if (data.byteLength > FILE_MAX) return fail(413, "O arquivo passa de 10 MB.");
    try {
      return Response.json({ id: this.chat.store(type, data, author) });
    } catch (e) {
      return fail(400, e instanceof Error ? e.message : "Arquivo inválido");
    }
  }

  private avatar(id: string) {
    const file = AVATAR_ID.test(id) ? this.people.avatar(id) : null;
    return file ? serve(file.type, file.data) : fail(404, "Foto não encontrada.");
  }

  private download(id: string) {
    const file = FILE_ID.test(id) ? this.chat.file(id) : null;
    return file ? serve(file.type, file.body) : fail(404, "Arquivo apagado.");
  }

  private async leave(ws: WebSocket) {
    const gone = member(ws);
    if (!gone) return;
    ws.serializeAttachment(null);
    this.broadcast();
    await this.standIfGone(gone.id);
  }

  /** Sem nenhuma aba aberta, a cadeira do Cassino fica livre (no meio da rodada, sai no pagamento). */
  private async standIfGone(account: string) {
    if (this.members().some(([, m]) => m.id === account)) return;
    if (!this.casino.view().seats.some((seat) => seat?.account === account)) return;
    try {
      await this.casinoDo(() => this.casino.stand(account, Date.now()));
    } catch (e) {
      console.error("Cassino: não deu para levantar quem saiu", e);
    }
  }

  /** O que quem mandou o pedido pode fazer, e contra quem. */
  private check(ws: WebSocket, power: number, target?: string) {
    const actor = this.people.actor(member(ws)!.id);
    if (target !== undefined && !this.accounts.get(target)) throw new Error("Essa conta não existe mais");
    if (!may(actor, power, target === undefined ? undefined : { admin: this.people.isAdmin(target) })) {
      throw new Error("Você não tem permissão para isso");
    }
    return actor;
  }

  /** Derruba as conexões de uma conta. */
  private async disconnect(account: string, code: number, reason: string) {
    for (const ws of this.ctx.getWebSockets(account)) {
      ws.serializeAttachment(null);
      ws.close(code, reason);
    }
    this.broadcast();
    // O fechamento não passa por leave() (o anexo já foi apagado): quem foi tirado levanta aqui.
    await this.standIfGone(account);
  }

  private handlers: { [K in Op]: (ws: WebSocket, args: Requests[K]["in"]) => Promise<Requests[K]["out"]> } = {
    publish: async (ws, { sdp, video, audio, light }) => {
      if (!str(sdp) || !str(video) || (audio !== null && !str(audio))) throw new Error("Pedido inválido");
      // Na prisão não se começa a compartilhar; quem já compartilhava segue (e pode republicar, como ao trocar a tela).
      if (this.accounts.get(member(ws)!.id)?.jailed && !member(ws)!.share) throw new Error("Na prisão não dá para compartilhar a tela");
      await this.withinLimit();
      const tracks = [{ mid: video, trackName: "video" }];
      if (audio !== null) tracks.push({ mid: audio, trackName: "audio" });
      const res = await this.sfu.publish(sdp, tracks);
      update(ws, (m) => {
        m.share = {
          id: crypto.randomUUID().slice(0, 8),
          session: res.session, audio: audio !== null, light: !!light, live: false,
        };
      });
      return { sdp: res.sdp };
    },

    live: async (ws) => {
      update(ws, (m) => {
        if (!m.share) throw new Error("Nenhuma transmissão ativa");
        m.share.live = true;
      });
      this.broadcast();
      return {};
    },

    unpublish: async (ws) => {
      update(ws, (m) => { m.share = null; });
      this.broadcast();
      return {};
    },

    watch: async (ws, { peer, layer }) => {
      if (!isLayer(layer)) throw new Error("Pedido inválido");
      const share = this.liveShare(peer);
      const known = member(ws)!.watches;
      if (!(peer in known) && Object.keys(known).length >= MAX_WATCHES) {
        throw new Error("Limite de telas abertas atingido");
      }
      await this.withinLimit();
      const names = share.audio ? ["video", "audio"] : ["video"];
      const { sdp, session, mid } = await this.sfu.pull(share.session, names, share.light ? layer : null);
      update(ws, (m) => { m.watches[peer] = { session, mid, share: share.id, layer }; });
      this.broadcast();
      return { sdp };
    },

    answer: async (ws, { peer, sdp }) => {
      const watch = member(ws)?.watches[peer];
      if (!watch || !str(sdp)) throw new Error("Pedido inválido");
      await this.sfu.answer(watch.session, sdp);
      return {};
    },

    layer: async (ws, { peer, layer }) => {
      const watch = member(ws)?.watches[peer];
      if (!watch || !isLayer(layer)) throw new Error("Pedido inválido");
      await this.sfu.setLayer(watch.session, watch.mid, layer);
      update(ws, (m) => { const w = m.watches[peer]; if (w) w.layer = layer; });
      this.broadcast();
      return {};
    },

    unwatch: async (ws, { peer }) => {
      update(ws, (m) => { delete m.watches[peer]; });
      this.broadcast();
      return {};
    },

    voiceJoin: async (ws, { channel, sdp, mid }) => {
      if (!isVoiceChannel(channel) || !str(sdp) || !str(mid)) throw new Error("Pedido inválido");
      const me = this.accounts.get(member(ws)!.id);
      if (me?.jailed) {
        // Depois de JAIL_MIN_MS preso, entrar num canal de voz solta a pessoa.
        const left = Math.ceil((me.jailedUntil - Date.now()) / 1000);
        if (left > 0) throw new Error(`Você está na prisão. Sai em ${left} s.`);
        this.accounts.setJailed(me.id, false);
        this.broadcastAccounts();
      }
      await this.withinLimit();
      const res = await this.sfu.publish(sdp, [{ mid, trackName: "voice" }]);
      update(ws, (m) => {
        m.voice = { id: crypto.randomUUID().slice(0, 8), channel, session: res.session, muted: false, deaf: false, live: false };
      });
      return { sdp: res.sdp };
    },

    voiceLive: async (ws) => {
      update(ws, (m) => {
        if (!m.voice) throw new Error("Você não está num canal de voz");
        m.voice.live = true;
      });
      this.broadcast();
      return {};
    },

    voiceState: async (ws, { muted, deaf }) => {
      const silenced = this.accounts.get(member(ws)!.id)?.silenced;
      update(ws, (m) => {
        if (!m.voice) throw new Error("Você não está num canal de voz");
        m.voice.muted = muted === true || !!silenced;
        m.voice.deaf = deaf === true;
      });
      this.broadcast();
      return {};
    },

    voiceLeave: async (ws) => {
      update(ws, (m) => { m.voice = null; });
      this.broadcast();
      return {};
    },

    listen: async (ws, { peer }) => {
      const mine = member(ws)?.voice;
      const theirs = this.members().find(([, m]) => m.id === peer)?.[1].voice;
      if (!mine?.live || !theirs?.live || theirs.channel !== mine.channel) {
        throw new Error("Essa pessoa não está no seu canal de voz");
      }
      await this.withinLimit();
      const { sdp, session } = await this.sfu.pull(theirs.session, ["voice"], null);
      return { sdp, session };
    },

    listenAnswer: async (_ws, { session, sdp }) => {
      if (typeof session !== "string" || !/^[\w-]{8,64}$/.test(session) || !str(sdp)) throw new Error("Pedido inválido");
      await this.sfu.answer(session, sdp);
      return {};
    },

    say: async (ws, { channel, text, file, w, h, name }) => {
      const me = this.accounts.get(member(ws)!.id)!;
      if (!isChatChannel(channel) || typeof text !== "string" || (file !== null && (typeof file !== "string" || !FILE_ID.test(file)))) {
        throw new Error("Pedido inválido");
      }
      const size = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 100_000 ? (v as number) : 0);
      const fileName = typeof name === "string" ? [...name.replace(/\p{C}/gu, "")].slice(0, 120).join("") : "";
      if (isDm(channel)) {
        const [a, b] = dmMembers(channel);
        if (a !== me.id && b !== me.id) throw new Error("Essa conversa não é sua");
        if (!this.accounts.get(a === me.id ? b : a)) throw new Error("Essa conta não existe mais");
      }
      const message = this.chat.add(channel, me.id, me.nick, me.avatar, text, file ? { id: file, w: size(w), h: size(h), name: fileName } : null);
      for (const other of this.audience(channel)) send(other, { t: "chat", messages: [message] });
      return {};
    },

    unsay: async (ws, { id }) => {
      const channel = Number.isInteger(id) ? this.visibleChannel(ws, id) : null;
      if (!channel || !this.chat.remove(id, this.authorOrPower(ws, POWERS.DELETE, channel))) {
        throw new Error("Não foi possível apagar a mensagem");
      }
      for (const other of this.audience(channel)) send(other, { t: "unchat", id });
      return {};
    },

    edit: async (ws, { id, text }) => {
      if (!Number.isInteger(id)) throw new Error("Pedido inválido");
      const channel = this.visibleChannel(ws, id);
      if (!channel) throw new Error("Essa mensagem foi apagada");
      const done = this.chat.edit(id, text, this.authorOrPower(ws, POWERS.EDIT, channel));
      for (const other of this.audience(channel)) send(other, { t: "edit", id, ...done });
      return {};
    },

    react: async (ws, { id, emoji }) => {
      if (!Number.isInteger(id) || !isEmoji(emoji)) throw new Error("Pedido inválido");
      const channel = this.visibleChannel(ws, id);
      const reactions = channel ? this.chat.react(id, emoji, member(ws)!.id) : null;
      if (!channel || !reactions) throw new Error("Essa mensagem foi apagada");
      for (const other of this.audience(channel)) send(other, { t: "react", id, reactions });
      return {};
    },

    profile: async (ws, { nick, avatar }) => {
      const me = member(ws)!.id;
      if (avatar !== undefined && avatar !== null
        && (typeof avatar !== "string" || !AVATAR_ID.test(avatar) || !this.people.hasAvatar(avatar))) {
        throw new Error("Foto não encontrada. Envie de novo.");
      }
      if (nick !== undefined) this.accounts.setNick(me, nick);
      if (avatar !== undefined) this.accounts.setAvatar(me, avatar);
      this.broadcastAccounts();
      this.broadcast();
      return {};
    },

    password: async (ws, { current, next }) => {
      await this.accounts.changePassword(member(ws)!.id, current, next);
      return {};
    },

    tagCreate: async (ws, { name, color, perms }) => {
      const id = this.people.createTag(this.people.actor(member(ws)!.id), name, color, perms);
      this.broadcastTags();
      return { id };
    },

    tagUpdate: async (ws, { id, name, color, perms }) => {
      if (!Number.isInteger(id)) throw new Error("Pedido inválido");
      this.people.updateTag(this.people.actor(member(ws)!.id), id, name, color, perms);
      this.broadcastTags();
      return {};
    },

    tagDelete: async (ws, { id }) => {
      if (!Number.isInteger(id)) throw new Error("Pedido inválido");
      this.people.deleteTag(this.people.actor(member(ws)!.id), id);
      this.broadcastTags();
      return {};
    },

    tagSet: async (ws, { account, tag, on }) => {
      if (typeof account !== "string" || !this.accounts.get(account) || !Number.isInteger(tag)) throw new Error("Pedido inválido");
      const me = member(ws)!.id;
      this.people.setTag(this.people.actor(me), me, account, tag, on === true);
      this.broadcastTags();
      return {};
    },

    bannerPost: async (ws, { text }) => {
      const me = this.accounts.get(member(ws)!.id)!;
      const next = this.people.post(me.id, me.nick, me.avatar, text, may(this.people.actor(me.id), POWERS.BANNER));
      await this.showBanner();
      return { next };
    },

    bannerDrop: async (ws) => {
      this.check(ws, POWERS.BANNER);
      this.people.drop();
      await this.showBanner();
      return {};
    },

    kick: async (ws, { account }) => {
      this.check(ws, POWERS.KICK, account);
      if (account === member(ws)!.id) throw new Error("Para sair, use o botão Sair");
      this.accounts.closeAll(account);
      await this.disconnect(account, CLOSE_KICKED, "tirado da sala");
      return {};
    },

    move: async (ws, { account, channel }) => {
      this.check(ws, POWERS.MOVE, account);
      if (channel !== null && !isVoiceChannel(channel)) throw new Error("Pedido inválido");
      const target = this.members().find(([, m]) => m.id === account && m.voice);
      if (!target) throw new Error("Essa pessoa não está num canal de voz");
      update(target[0], (m) => {
        if (channel === null) m.voice = null;
        else if (m.voice) m.voice.channel = channel;
      });
      send(target[0], { t: "moved", channel });
      this.broadcast();
      return {};
    },

    jail: async (ws, { account, on, channel }) => {
      this.check(ws, POWERS.MOVE, account);
      if (channel !== undefined && (on === true || !isVoiceChannel(channel))) throw new Error("Pedido inválido");
      if (account === member(ws)!.id) throw new Error("Você não pode mandar a si mesmo para a prisão");
      // Ao prender, guarda o canal de voz de onde a pessoa saiu: é para lá que ela volta depois da pena.
      const from = on === true ? [...this.members()].find(([, m]) => m.id === account && m.voice)?.[1].voice?.channel ?? null : null;
      this.accounts.setJailed(account, on === true, from);
      if (on === true) await this.wakeBy(this.accounts.nextRelease()!);
      // Na prisão não se joga: levanta da mesa (com aposta em jogo, sai no pagamento).
      if (on === true) await this.casinoDo(() => this.casino.stand(account, Date.now()));
      // A conta nova vai antes do aviso: quem é solto já entra na voz ao recebê-lo.
      this.broadcastAccounts();
      if (on === true) {
        // Sai da voz; a tela, se estiver compartilhando, continua.
        for (const [target, m] of this.members()) {
          if (m.id !== account) continue;
          if (m.voice) update(target, (t) => { t.voice = null; });
          send(target, { t: "moved", channel: null, jail: true });
        }
      } else {
        // Solta: a pessoa é avisada e, se foi arrastada para um canal, o navegador dela entra nele.
        for (const [target, m] of this.members()) {
          if (m.id === account) send(target, { t: "moved", channel: channel ?? null, released: true });
        }
      }
      this.broadcast();
      return {};
    },

    silence: async (ws, { account, on }) => {
      this.check(ws, POWERS.SILENCE, account);
      if (account === member(ws)!.id) throw new Error("Você não pode silenciar a si mesmo");
      this.accounts.setSilenced(account, on === true);
      if (on === true) {
        for (const [target, m] of this.members()) {
          if (m.id === account && m.voice) update(target, (t) => { if (t.voice) t.voice.muted = true; });
        }
      }
      this.broadcastAccounts();
      this.broadcast();
      return {};
    },

    rename: async (ws, { account, nick }) => {
      this.check(ws, POWERS.ACCOUNTS, account);
      this.accounts.setNick(account, nick);
      this.broadcastAccounts();
      this.broadcast();
      return {};
    },

    resetPassword: async (ws, { account }) => {
      this.check(ws, POWERS.ACCOUNTS, account);
      const password = await this.accounts.resetPassword(account);
      if (account !== member(ws)!.id) await this.disconnect(account, CLOSE_SIGNED_OUT, "senha nova");
      return { password };
    },

    removeAccount: async (ws, { account }) => {
      this.check(ws, POWERS.ACCOUNTS, account);
      if (account === member(ws)!.id) throw new Error("Você não pode remover a própria conta");
      if (this.people.lastAdmin(account)) throw new Error("Precisa sobrar pelo menos um Admin");
      this.accounts.remove(account);
      this.people.forget(account);
      await this.casinoDo(() => this.casino.remove(account));
      await this.disconnect(account, CLOSE_REMOVED, "conta removida");
      this.broadcastAccounts();
      this.broadcastTags();
      return {};
    },

    search: async (ws, { q }) => {
      if (typeof q !== "string" || q.trim().length < 2 || q.length > 100) throw new Error("Digite pelo menos 2 letras");
      return { messages: this.chat.search(q.trim(), member(ws)!.id) };
    },

    history: async (ws, { channel, before }) => {
      if (!isChatChannel(channel) || !Number.isInteger(before)) throw new Error("Pedido inválido");
      if (isDm(channel) && !dmMembers(channel).includes(member(ws)!.id)) throw new Error("Essa conversa não é sua");
      return this.chat.page(channel, before);
    },

    usage: async (_ws, { bytes }) => {
      if (typeof bytes !== "number" || !(bytes >= 0)) throw new Error("Pedido inválido");
      return bytes > 0 ? usage(this.env).add(bytes) : usage(this.env).status();
    },

    casinoSit: async (ws, args) => {
      if (this.accounts.get(member(ws)!.id)?.jailed) throw new Error("Na prisão não dá para sentar na mesa");
      return this.casinoOp("casinoSit")(ws, args);
    },
    casinoStand: this.casinoOp("casinoStand"),
    casinoBet: this.casinoOp("casinoBet"),
    casinoInsurance: this.casinoOp("casinoInsurance"),
    casinoAct: this.casinoOp("casinoAct"),
    casinoLoan: this.casinoOp("casinoLoan"),
    casinoRepay: this.casinoOp("casinoRepay"),

    casinoForgive: async (ws, args) => {
      this.check(ws, POWERS.CASINO);
      return this.casinoOp("casinoForgive")(ws, args);
    },

    casinoSeason: async (ws) => {
      this.check(ws, POWERS.CASINO);
      return this.casinoDo(() => this.casino.requestSeason(member(ws)!.id));
    },

    casinoHall: async () => ({ hall: this.casino.hall() }),
  };

  /** Passou do teto do mês: ninguém começa a transmitir ou assistir até o ciclo virar. */
  private async withinLimit() {
    const { used, limit, resets } = await usage(this.env).status();
    if (used < limit) return;
    const [, month, day] = resets.split("-");
    throw new Error(`O limite de tráfego do mês acabou. Volta a funcionar em ${day}/${month}.`);
  }

  private liveShare(peer: string) {
    const share = this.members().find(([, m]) => m.id === peer)?.[1].share;
    if (!share?.live) throw new Error("Essa tela não está mais sendo compartilhada");
    return share;
  }

  private members() {
    return this.ctx.getWebSockets().flatMap((ws): [WebSocket, Member][] => {
      const m = member(ws);
      return m ? [[ws, m]] : [];
    });
  }

  /** Quem escreveu pode; outra pessoa só com o poder, e nunca contra um Admin sem ser Admin. */
  /** Numa conversa privada só o autor edita ou apaga: os poderes da moderação não valem lá. */
  private authorOrPower(ws: WebSocket, power: number, channel: ChatChannel) {
    const me = member(ws)!.id;
    const actor = this.people.actor(me);
    return (author: string) => author === me || (!isDm(channel) && may(actor, power, { admin: this.people.isAdmin(author) }));
  }

  /** Quem recebe o que acontece num canal: todo mundo, ou só as duas pessoas da conversa privada. */
  private audience(channel: ChatChannel) {
    const only = isDm(channel) ? dmMembers(channel) : null;
    return this.members().filter(([, m]) => !only || only.includes(m.id)).map(([ws]) => ws);
  }

  /** Canal de uma mensagem que essa pessoa pode ver (conversa privada só para as duas), ou null. */
  private visibleChannel(ws: WebSocket, id: number) {
    const channel = this.chat.channelOf(id);
    if (!channel || (isDm(channel) && !dmMembers(channel).includes(member(ws)!.id))) return null;
    return channel;
  }

  private broadcastAccounts() {
    const accounts = this.accounts.all();
    for (const [ws] of this.members()) send(ws, { t: "accounts", accounts });
  }

  private casinoMessage(): ServerMessage {
    return { t: "casino", table: this.casino.view(), ranking: this.casino.ranking(this.accounts.all().map((a) => a.id)) };
  }

  private broadcastCasino() {
    const msg = this.casinoMessage();
    for (const [ws] of this.members()) send(ws, msg);
  }

  private broadcastTags() {
    const tags = this.people.tags();
    for (const [ws] of this.members()) send(ws, { t: "tags", ...tags });
  }

  private broadcast() {
    const all = this.members();
    const live = new Map(all.flatMap(([, m]) => (m.share?.live ? [[m.id, m.share.id] as const] : [])));
    const accounts = new Map(this.accounts.all().map((a) => [a.id, a]));
    const peers = all.filter(([, m]) => accounts.has(m.id)).map(([, { id, share, watches, voice }]): Peer => ({
      id,
      nick: accounts.get(id)!.nick,
      avatar: accounts.get(id)!.avatar,
      silenced: accounts.get(id)!.silenced,
      share: share?.live ? { id: share.id, audio: share.audio, light: share.light } : null,
      voice: voice?.live
        ? { id: voice.id, channel: voice.channel, muted: voice.muted || accounts.get(id)!.silenced, deaf: voice.deaf }
        : null,
      watching: Object.fromEntries(
        Object.entries(watches).filter(([p, w]) => live.get(p) === w.share).map(([p, w]) => [p, w.layer]),
      ),
    }));
    for (const [ws] of all) send(ws, { t: "state", peers });
  }
}

/** Arquivo enviado por alguém: nunca roda como página, e o id nunca muda de conteúdo. */
function serve(type: string, body: BodyInit) {
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    },
  });
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

const sessionCookie = (token: string) =>
  `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_MS / 1000}`;

function cookie(request: Request, name: string) {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

const member = (ws: WebSocket) => ws.deserializeAttachment() as Member | null;

/** Relê o anexo na hora de gravar: outra mensagem pode ter mudado o estado durante um await. */
function update(ws: WebSocket, change: (m: Member) => void) {
  const m = member(ws);
  if (!m) throw new Error("Você saiu da sala");
  change(m);
  ws.serializeAttachment(m);
}

function send(ws: WebSocket, msg: ServerMessage) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // O socket já fechou; webSocketClose cuida do resto.
  }
}
