import { batch, signal } from "@preact/signals";
import type { IceServer, Peer, VoiceChannel } from "../shared/protocol";
import { connected } from "./publisher";
import { voiceOpus } from "./quality";
import { describe, report } from "./report";
import type { Request } from "./socket";

/** Volume da fala acima do qual alguém aparece falando (RMS de 0 a 1). */
const SPEAKING_RMS = 0.02;
/** O anel de quem fala fica aceso um pouco depois da última sílaba, para não piscar. */
const SPEAKING_HOLD = 350;
const TICK = 150;
/** Energia acumulada no microfone que conta como ter falado (cerca de 0,2 s de fala normal). */
const SPOKE_ENERGY = 0.002;
const IDLE_WARNING = 60_000;
const MAX_RETRIES = 5;
/** Volume máximo da voz de alguém (200%). */
export const MAX_VOICE_VOLUME = 2;

interface Api {
  request: Request;
  ice(): IceServer[];
  me(): string;
  peers(): Peer[];
  /** Silenciado pela moderação: o microfone não liga. */
  silenced(): boolean;
  /** Na prisão: não entra em canal de voz. */
  jailed(): boolean;
  /** Avisos para a pessoa (erros e a saída por inatividade). */
  notice(text: string): void;
}

/** O canal de voz em que esta aba está: microfone publicado e uma conexão por pessoa ouvida. */
export class Voice {
  readonly channel = signal<VoiceChannel | null>(null);
  readonly status = signal<"off" | "connecting" | "on">("off");
  readonly muted = signal(localStorage.getItem("voiceMuted") === "1");
  readonly deaf = signal(false);
  /** Supressão de ruído do navegador (ligada por padrão). */
  readonly noiseSuppression = signal(localStorage.getItem("noiseSuppression") !== "0");
  /** Ids de quem está falando agora, incluindo eu. */
  readonly speaking = signal<ReadonlySet<string>>(new Set());
  /** Falta pouco para sair por inatividade. */
  readonly idleWarning = signal(false);
  readonly listeners = new Map<string, Listener>();
  /** Minutos sem falar até sair do canal; a sala informa ao entrar. */
  idleMinutes = 30;
  pc: RTCPeerConnection | null = null;

  private mic: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private meter: AnalyserNode | null = null;
  private heard = new Map<string, number>();
  private lastSpoke = 0;
  private energy = 0;
  private energyAt = 0;
  private timer = 0;
  private run = 0;
  private mutedBeforeDeaf = false;

  constructor(private api: Api) {}

  /** Entra (ou troca de) canal. Precisa ser chamado de um clique: o navegador exige para o microfone e o som. */
  async join(channel: VoiceChannel) {
    if (this.channel.value === channel && this.status.value !== "off") return;
    if (this.api.jailed()) return this.api.notice("Você está na prisão: lá não tem canal de voz. Espere alguém soltar você.");
    if (!this.mic) {
      this.ctx ??= new AudioContext();
      void this.ctx.resume();
      try {
        this.mic = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
      } catch (e) {
        this.api.notice(e instanceof DOMException && e.name === "NotAllowedError"
          ? "O navegador não liberou o microfone. Permita o microfone para este site e tente de novo."
          : `Não foi possível abrir o microfone. ${describe(e).message}`);
        report("voice:mic-error", describe(e));
        this.release();
        return;
      }
      this.watchMic();
      this.applyMute();
    }
    batch(() => {
      this.channel.value = channel;
      this.status.value = "connecting";
      this.idleWarning.value = false;
    });
    this.lastSpoke = Date.now();
    this.energy = 0;
    clearInterval(this.timer);
    this.timer = window.setInterval(() => void this.tick(), TICK);
    this.closeListeners();
    await this.publish();
  }

  /** Sai do canal e solta o microfone. */
  leave() {
    if (this.status.value === "off" && !this.mic) return;
    this.release();
    void this.api.request("voiceLeave", {}).catch(() => {});
  }

  setMuted(muted: boolean) {
    if (!muted && this.api.silenced()) {
      this.api.notice("A moderação silenciou seu microfone.");
      return;
    }
    batch(() => {
      this.muted.value = muted;
      // Como no Discord: ligar o microfone também volta a ouvir.
      if (!muted && this.deaf.value) this.deaf.value = false;
    });
    localStorage.setItem("voiceMuted", muted ? "1" : "0");
    this.applyMute();
    this.sendState();
    this.reconcile();
  }

  setDeaf(deaf: boolean) {
    batch(() => {
      if (deaf) this.mutedBeforeDeaf = this.muted.value;
      this.deaf.value = deaf;
      this.muted.value = deaf || this.mutedBeforeDeaf || this.api.silenced();
    });
    this.applyMute();
    this.sendState();
    this.reconcile();
  }

  /** Volta a contar o tempo sem falar (botão "Continuar no canal"). */
  stillHere() {
    this.lastSpoke = Date.now();
    this.idleWarning.value = false;
  }

  /** Troca o microfone sem sair do canal. */
  async setMic(deviceId: string) {
    localStorage.setItem("micDevice", deviceId);
    if (!this.mic) return;
    try {
      const next = await navigator.mediaDevices.getUserMedia({ audio: micConstraints() });
      const track = next.getAudioTracks()[0]!;
      await this.pc?.getSenders().find((s) => s.track?.kind === "audio")?.replaceTrack(track);
      this.mic.getTracks().forEach((t) => t.stop());
      this.mic = next;
      this.watchMic();
      this.applyMute();
    } catch (e) {
      this.api.notice(`Não foi possível trocar o microfone. ${describe(e).message}`);
    }
  }

  /** Liga ou desliga a supressão de ruído; o microfone é reaberto com a escolha nova. */
  async setNoiseSuppression(on: boolean) {
    this.noiseSuppression.value = on;
    localStorage.setItem("noiseSuppression", on ? "1" : "0");
    if (this.mic) await this.setMic(localStorage.getItem("micDevice") ?? "");
  }

  /** A moderação mudou o meu canal (o microfone segue publicado), ou me tirou do canal (null). */
  movedTo(channel: VoiceChannel | null) {
    if (!channel) return this.release();
    if (!this.mic) return;
    this.channel.value = channel;
    this.lastSpoke = Date.now();
    this.reconcile();
  }

  setVolume(peer: string, volume: number) {
    localStorage.setItem(`voiceVolume:${peer}`, String(volume));
    this.listeners.get(peer)?.setVolume(volume);
  }

  /** A sala caiu: as conexões morrem com ela, mas o canal e o microfone ficam para a volta. */
  suspend() {
    if (this.status.value === "off") return;
    this.run++;
    this.pc?.close();
    this.pc = null;
    this.closeListeners();
    this.status.value = "connecting";
  }

  /** A sala voltou: publica o microfone de novo. */
  resume() {
    if (this.channel.value && this.mic) void this.publish();
  }

  /** Aproxima as pessoas ouvidas de quem está no meu canal agora. */
  reconcile() {
    const wanted = new Map<string, string>();
    if (this.status.value === "on" && this.channel.value && !this.deaf.value) {
      for (const p of this.api.peers()) {
        // Quem a moderação silenciou não é ouvido por ninguém, mesmo que o navegador dele mande som.
        if (p.id !== this.api.me() && p.voice?.channel === this.channel.value && !p.silenced) wanted.set(p.id, p.voice.id);
      }
    }
    for (const [peer, l] of this.listeners) {
      if (wanted.get(peer) === l.voiceId) continue;
      l.close();
      this.listeners.delete(peer);
    }
    for (const [peer, voiceId] of wanted) {
      if (this.listeners.has(peer)) continue;
      const l = new Listener(peer, voiceId, this.api.request, this.api.ice, this.ctx, storedVoiceVolume(peer));
      this.listeners.set(peer, l);
      void l.open();
    }
  }

  private async publish(attempt = 0, run = ++this.run): Promise<void> {
    const channel = this.channel.value;
    const track = this.mic?.getAudioTracks()[0];
    if (!channel || !track) return;
    this.pc?.close();
    const pc = (this.pc = new RTCPeerConnection({ iceServers: this.api.ice(), bundlePolicy: "max-bundle" }));
    this.status.value = "connecting";
    try {
      const t = pc.addTransceiver(track, {
        direction: "sendonly",
        sendEncodings: [{ maxBitrate: 40_000, priority: "high", networkPriority: "high" } as RTCRtpEncodingParameters],
      });
      await pc.setLocalDescription(await pc.createOffer());
      const { sdp } = await this.api.request("voiceJoin", { channel, sdp: pc.localDescription!.sdp, mid: t.mid! });
      if (run !== this.run) return pc.close();
      await pc.setRemoteDescription({ type: "answer", sdp: voiceOpus(sdp) });
      await connected(pc);
      if (run !== this.run) return pc.close();
      await this.api.request("voiceLive", {});
      if (this.muted.value || this.deaf.value) this.sendState();
      this.status.value = "on";
      report("voice:live", { channel, attempt });
      pc.addEventListener("connectionstatechange", () => {
        if (pc.connectionState === "failed" && run === this.run) void this.publish();
      });
      this.reconcile();
    } catch (e) {
      if (run !== this.run) return pc.close();
      report("voice:publish-error", { ...describe(e), attempt });
      if (attempt >= 3) {
        this.api.notice(`Não foi possível entrar no canal de voz. ${describe(e).message}`);
        return this.leave();
      }
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      if (run === this.run) return this.publish(attempt + 1, run);
    }
  }

  private async tick() {
    const now = Date.now();
    const me = this.api.me();
    if (this.meter && !this.muted.value && rms(this.meter) > SPEAKING_RMS) this.heard.set(me, now);
    for (const [peer, l] of this.listeners) {
      if (l.level() > SPEAKING_RMS) this.heard.set(peer, now);
    }
    const loud = new Set([...this.heard].filter(([, t]) => now - t < SPEAKING_HOLD).map(([id]) => id));
    const before = this.speaking.value;
    if (loud.size !== before.size || [...loud].some((id) => !before.has(id))) this.speaking.value = loud;

    if (this.status.value === "off") return;
    // A energia acumulada pega a fala mesmo com a aba em segundo plano, quando o navegador só roda isto uma vez por minuto.
    const total = now - this.energyAt >= 1000 ? await micEnergy(this.pc) : null;
    if (total !== null) {
      this.energyAt = now;
      if (total < this.energy) this.energy = 0; // conexão nova: o contador recomeçou
      if (total - this.energy > SPOKE_ENERGY) this.lastSpoke = now;
      this.energy = total;
    }
    if (this.heard.get(me) === now) this.lastSpoke = now;
    const idleMs = ((globalThis as { voiceIdleMs?: number }).voiceIdleMs ?? this.idleMinutes * 60_000);
    const idle = now - this.lastSpoke;
    if (idle >= idleMs) {
      const minutes = Math.round(idleMs / 60_000);
      this.leave();
      this.api.notice(`Você saiu do canal de voz depois de ${minutes > 0 ? `${minutes} minutos` : "um tempo"} sem falar.`);
      report("voice:idle-kick", { minutes });
      return;
    }
    const warn = idle >= idleMs - Math.min(IDLE_WARNING, idleMs / 4);
    if (warn !== this.idleWarning.value) this.idleWarning.value = warn;
  }

  private watchMic() {
    if (!this.ctx || !this.mic) return;
    this.meter?.disconnect();
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = 1024;
    this.ctx.createMediaStreamSource(this.mic).connect(this.meter);
  }

  private applyMute() {
    this.mic?.getAudioTracks().forEach((t) => (t.enabled = !this.muted.value));
  }

  private sendState() {
    if (this.status.value !== "on") return;
    void this.api.request("voiceState", { muted: this.muted.value, deaf: this.deaf.value }).catch(() => {});
  }

  private closeListeners() {
    this.listeners.forEach((l) => l.close());
    this.listeners.clear();
  }

  private release() {
    this.run++;
    clearInterval(this.timer);
    this.pc?.close();
    this.pc = null;
    this.closeListeners();
    this.mic?.getTracks().forEach((t) => t.stop());
    this.mic = null;
    this.meter?.disconnect();
    this.meter = null;
    batch(() => {
      this.channel.value = null;
      this.status.value = "off";
      this.deaf.value = false;
      this.idleWarning.value = false;
      this.speaking.value = new Set();
    });
    this.heard.clear();
  }
}

/** A voz de uma pessoa do canal. */
class Listener {
  readonly audio = new Audio();
  pc: RTCPeerConnection | null = null;
  private meter: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  /** Só existe acima de 100%: o elemento de áudio não passa disso. */
  private boost: GainNode | null = null;
  private closed = false;

  constructor(
    readonly peer: string,
    readonly voiceId: string,
    private request: Request,
    private ice: () => IceServer[],
    private ctx: AudioContext | null,
    private volume: number,
  ) {
    this.audio.autoplay = true;
  }

  /**
   * Até 100% o volume fica no elemento de áudio (com o cancelamento de eco do
   * navegador). Acima disso o som passa por um ganho, e o elemento fica mudo
   * (o Chrome só entrega a voz ao Web Audio com ele tocando).
   */
  setVolume(volume: number) {
    this.volume = volume;
    if (volume <= 1 || !this.ctx || !this.source) {
      this.boost?.disconnect();
      this.boost = null;
      this.audio.muted = false;
      this.audio.volume = Math.min(1, volume);
      return;
    }
    if (!this.boost) {
      this.boost = this.ctx.createGain();
      this.source.connect(this.boost).connect(this.ctx.destination);
    }
    this.boost.gain.value = volume;
    this.audio.muted = true;
  }

  async open(attempt = 0): Promise<void> {
    if (this.closed) return;
    this.pc?.close();
    const pc = (this.pc = new RTCPeerConnection({ iceServers: this.ice(), bundlePolicy: "max-bundle" }));
    pc.addEventListener("track", (e) => {
      const stream = new MediaStream([e.track]);
      this.audio.srcObject = stream;
      void this.audio.play().catch(() => {});
      if (this.ctx) {
        this.boost?.disconnect();
        this.boost = null;
        this.meter = this.ctx.createAnalyser();
        this.meter.fftSize = 1024;
        this.source = this.ctx.createMediaStreamSource(stream);
        this.source.connect(this.meter);
      }
      this.setVolume(this.volume);
    });
    try {
      const { sdp, session } = await this.request("listen", { peer: this.peer });
      if (this.closed || this.pc !== pc) return pc.close();
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await this.request("listenAnswer", { session, sdp: pc.localDescription!.sdp });
      await connected(pc);
      pc.addEventListener("connectionstatechange", () => {
        if (pc.connectionState === "failed" && this.pc === pc) void this.open();
      });
    } catch (e) {
      if (this.closed || this.pc !== pc) return pc.close();
      report("voice:listen-error", { ...describe(e), attempt });
      if (attempt >= MAX_RETRIES) return;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      return this.open(attempt + 1);
    }
  }

  level() {
    return this.meter ? rms(this.meter) : 0;
  }

  close() {
    this.closed = true;
    this.pc?.close();
    this.pc = null;
    this.meter?.disconnect();
    this.boost?.disconnect();
    this.source?.disconnect();
    this.audio.srcObject = null;
  }
}

/** Microfone com o tratamento de voz do navegador: eco, ruído e ganho. */
function micConstraints(): MediaTrackConstraints {
  const device = localStorage.getItem("micDevice");
  const clean = localStorage.getItem("noiseSuppression") !== "0";
  return {
    ...(device ? { deviceId: { ideal: device } } : {}),
    echoCancellation: true, noiseSuppression: clean, autoGainControl: true, channelCount: 1,
    // Isolamento de voz: supressão mais forte, feita pelo sistema, onde o navegador oferece.
    ...({ voiceIsolation: clean } as MediaTrackConstraints),
  };
}

export function storedVoiceVolume(account: string) {
  const v = Number(localStorage.getItem(`voiceVolume:${account}`) ?? 1);
  return Number.isFinite(v) && v >= 0 && v <= MAX_VOICE_VOLUME ? v : 1;
}

const samples = new Float32Array(1024);
function rms(meter: AnalyserNode) {
  meter.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const s of samples) sum += s * s;
  return Math.sqrt(sum / samples.length);
}

/** Energia total que passou pelo microfone nesta conexão (estatística do WebRTC). */
async function micEnergy(pc: RTCPeerConnection | null): Promise<number | null> {
  if (!pc) return null;
  try {
    for (const r of (await pc.getStats()).values()) {
      if (r.type === "media-source" && r.kind === "audio" && typeof r.totalAudioEnergy === "number") return r.totalAudioEnergy;
    }
  } catch {
    // Conexão fechando.
  }
  return null;
}
