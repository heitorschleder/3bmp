import type { IceServer, Layer, Requests } from "../shared/protocol";
import { pickCodec } from "./codec";
import { captureConstraints, encodingLimits, orderCodecs, stereoOpus, withStartBitrate, type Settings } from "./quality";

export interface PublishApi {
  publish(args: Requests["publish"]["in"]): Promise<Requests["publish"]["out"]>;
  live(): Promise<unknown>;
}

const IDLE_DELAY = 3000;

/** A entrada de áudio escolhida não abriu (desconectada, sem permissão ou ocupada). */
export class AudioSourceError extends Error {
  constructor(readonly cause: unknown) {
    super(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause));
    this.name = "AudioSourceError";
  }
}

/** Volume do som enviado, de 0 a 1, guardado entre transmissões. */
export function storedSendVolume() {
  const v = Number(localStorage.getItem("sendVolume") ?? 1);
  return Number.isFinite(v) && v >= 0 && v <= 1 ? v : 1;
}

/** Uma captura de tela e sua conexão de envio. A captura sobrevive a reconexões. */
export class Publisher {
  pc: RTCPeerConnection | null = null;
  private watched: ReadonlySet<Layer> = new Set();
  private idleTimer = 0;
  private stopped = false;
  private mixer: { ctx: AudioContext; gain: GainNode; track: MediaStreamTrack } | null = null;

  private constructor(
    readonly stream: MediaStream,
    private settings: Settings,
    private api: PublishApi,
    private onLost: () => void,
  ) {}

  /** Precisa ser chamado direto de um clique: o navegador exige. */
  static async capture(settings: Settings, api: PublishApi, on: { ended(): void; lost(): void }) {
    // Criado ainda dentro do clique: fora dele o navegador deixa o áudio suspenso.
    const ctx = settings.audio ? new AudioContext() : null;
    const fromDevice = settings.audio && !!settings.audioSource;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia(settings.plainAudio && settings.audio && !fromDevice
        ? { video: true, audio: true }
        : {
          video: captureConstraints(settings),
          audio: settings.audio && !fromDevice
            // restrictOwnAudio: o som do sistema vem sem o que esta página toca (as vozes do canal), para não voltar para elas.
            ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...{ restrictOwnAudio: true } }
            : false,
          // Dicas para o seletor do navegador; quem não conhece ignora. Com `windowAudio: "window"`, escolher
          // a janela de um jogo manda só o som do jogo, sem passar pelo som do sistema (nem pelo Discord).
          ...{ systemAudio: "include", windowAudio: "window", surfaceSwitching: "include", selfBrowserSurface: "exclude" },
        });
      if (settings.plainAudio) await stream.getVideoTracks()[0]?.applyConstraints(captureConstraints(settings)).catch(() => {});
    } catch (e) {
      void ctx?.close();
      throw e;
    }
    if (fromDevice) {
      // O som vem de uma entrada (Mixagem estéreo, VB-Cable...): não depende do som do sistema do navegador.
      try {
        const input = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: { exact: settings.audioSource },
            echoCancellation: false, noiseSuppression: false, autoGainControl: false,
            channelCount: { ideal: 2 }, sampleRate: { ideal: 48_000 },
          },
        });
        input.getAudioTracks().forEach((t) => stream.addTrack(t));
      } catch (e) {
        stream.getTracks().forEach((t) => t.stop());
        void ctx?.close();
        throw new AudioSourceError(e);
      }
    }
    const self = new Publisher(stream, settings, api, on.lost);
    self.mix(ctx);
    self.video.addEventListener("ended", on.ended);
    self.applyHint();
    return self;
  }

  get video() {
    return this.stream.getVideoTracks()[0]!;
  }

  get hasAudio() {
    return this.stream.getAudioTracks().length > 0;
  }

  async connect(iceServers: IceServer[]) {
    this.pc?.close();
    const pc = (this.pc = new RTCPeerConnection({ iceServers, bundlePolicy: "max-bundle" }));
    const layers: Layer[] = this.settings.light ? ["f", "h"] : ["f"];
    const video = pc.addTransceiver(this.video, {
      direction: "sendonly",
      streams: [this.stream],
      sendEncodings: layers.map((l) => ({
        ...(layers.length > 1 ? { rid: l } : {}),
        ...encodingLimits(l, this.settings, new Set(layers)),
      })),
    });
    const audioTrack = this.mixer?.track ?? this.stream.getAudioTracks()[0];
    const audio = audioTrack && pc.addTransceiver(audioTrack, {
      direction: "sendonly",
      streams: [this.stream],
      sendEncodings: [{ maxBitrate: 128_000 }],
    });
    const codecs = RTCRtpSender.getCapabilities("video")?.codecs;
    if (codecs && "setCodecPreferences" in video) {
      video.setCodecPreferences(orderCodecs(codecs, await pickCodec(this.settings)));
    }

    await pc.setLocalDescription(await pc.createOffer());
    const { sdp } = await this.api.publish({
      sdp: pc.localDescription!.sdp,
      video: video.mid!,
      audio: audio ? audio.mid : null,
      light: this.settings.light,
    });
    if (this.pc !== pc || this.stopped) return pc.close();
    await pc.setRemoteDescription({ type: "answer", sdp: withStartBitrate(stereoOpus(sdp), this.settings) });
    await connected(pc);
    // Só anuncia depois de conectar: antes disso o SFU ainda não tem o que repassar.
    await this.api.live();
    if (this.pc !== pc || this.stopped) return;
    pc.addEventListener("connectionstatechange", () => {
      if (pc.connectionState === "failed" && this.pc === pc) this.onLost();
    });
    this.setWatched(this.watched);
  }

  /** Ajusta o encoder ao que está sendo assistido agora. */
  setWatched(watched: ReadonlySet<Layer>) {
    const grew = [...watched].some((l) => !this.watched.has(l));
    this.watched = watched;
    clearTimeout(this.idleTimer);
    // Sobe na hora; desce com folga, para não oscilar quando alguém recarrega a página.
    if (grew) void this.applyLimits();
    else this.idleTimer = window.setTimeout(() => void this.applyLimits(), IDLE_DELAY);
  }

  /** Troca resolução, FPS e tipo de conteúdo sem renegociar. */
  async update(settings: Settings) {
    this.settings = { ...settings, audio: this.settings.audio, audioSource: this.settings.audioSource, codec: this.settings.codec, light: this.settings.light };
    this.applyHint();
    await this.video.applyConstraints(captureConstraints(this.settings));
    await this.applyLimits();
  }

  /** Muda o volume do som enviado para todos, sem renegociar. */
  setVolume(volume: number) {
    if (!this.mixer) return;
    const { ctx, gain } = this.mixer;
    // Uma rampa curta evita o estalo de um salto brusco.
    gain.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
    localStorage.setItem("sendVolume", String(volume));
  }

  /** Passa o som capturado por um controle de volume antes de enviar. */
  private mix(ctx: AudioContext | null) {
    const track = this.stream.getAudioTracks()[0];
    if (!ctx || !track) return void ctx?.close();
    const gain = new GainNode(ctx, { gain: storedSendVolume() });
    const out = new MediaStreamAudioDestinationNode(ctx, { channelCount: 2 });
    ctx.createMediaStreamSource(new MediaStream([track])).connect(gain).connect(out);
    const sent = out.stream.getAudioTracks()[0]!;
    sent.contentHint = "music";
    this.mixer = { ctx, gain, track: sent };
    void ctx.resume();
  }

  stop() {
    this.stopped = true;
    this.mixer?.track.stop();
    void this.mixer?.ctx.close();
    this.mixer = null;
    clearTimeout(this.idleTimer);
    this.stream.getTracks().forEach((t) => t.stop());
    this.pc?.close();
    this.pc = null;
  }

  private applyHint() {
    this.video.contentHint = this.settings.content === "text" ? "detail" : "motion";
  }

  private limiting = Promise.resolve();

  /** Em fila: setParameters falha se outra chamada estiver em andamento. */
  private applyLimits() {
    this.limiting = this.limiting.then(async () => {
      const sender = this.pc?.getSenders().find((s) => s.track?.kind === "video");
      if (!sender) return;
      const params = sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: string };
      for (const e of params.encodings) {
        Object.assign(e, encodingLimits((e.rid as Layer) || "f", this.settings, this.watched));
      }
      params.degradationPreference = this.settings.content === "text" ? "maintain-resolution" : "maintain-framerate";
      await sender.setParameters(params);
    }).catch((e) => console.warn("Não foi possível ajustar o encoder", e));
    return this.limiting;
  }
}

export function connected(pc: RTCPeerConnection, timeout = 15_000) {
  return new Promise<void>((resolve, reject) => {
    const done = (error?: string) => {
      clearTimeout(timer);
      pc.removeEventListener("connectionstatechange", check);
      error ? reject(new Error(error)) : resolve();
    };
    const check = () => {
      if (pc.connectionState === "connected") done();
      else if (pc.connectionState === "failed" || pc.connectionState === "closed") done("A conexão de vídeo falhou");
    };
    const timer = setTimeout(
      () => done("A conexão de vídeo não foi estabelecida. A rede pode estar bloqueando UDP."), timeout);
    pc.addEventListener("connectionstatechange", check);
    check();
  });
}
