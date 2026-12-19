import { signal } from "@preact/signals";
import type { IceServer, Layer } from "../shared/protocol";
import { connected } from "./publisher";
import { stereoOpus } from "./quality";
import { report } from "./report";
import type { Request } from "./socket";

const MAX_RETRIES = 5;

/**
 * Uma tela aberta. Cada uma tem a própria conexão: fechar libera tudo de uma
 * vez, e uma falha não afeta as outras.
 */
export class Watcher {
  readonly status = signal<"connecting" | "playing" | "failed">("connecting");
  readonly stream = signal<MediaStream | null>(null);
  readonly layer = signal<Layer>("f");
  readonly error = signal("");
  pc: RTCPeerConnection | null = null;
  shareId = "";
  private attempt = 0;
  private timer = 0;
  private run = 0;

  constructor(readonly peer: string, private request: Request, private ice: () => IceServer[]) {}

  /** Conecta (ou reconecta) à publicação indicada. */
  open(shareId: string) {
    this.shareId = shareId;
    this.attempt = 0;
    void this.connect();
  }

  /** Solta a conexão mas mantém a tela aberta na interface. */
  suspend() {
    if (!this.shareId) return;
    this.release();
    this.status.value = "connecting";
    void this.request("unwatch", { peer: this.peer }).catch(() => {});
  }

  close() {
    this.release();
    void this.request("unwatch", { peer: this.peer }).catch(() => {});
  }

  /** Solta a conexão sem avisar a sala (ela já sabe ou caiu). */
  release() {
    this.run++;
    this.layerTimers.forEach(clearTimeout);
    this.shareId = "";
    clearTimeout(this.timer);
    this.pc?.close();
    this.pc = null;
    this.stream.value = null;
  }

  async setLayer(layer: Layer) {
    const before = this.layer.value;
    this.layer.value = layer;
    if (!this.pc) return;
    try {
      await this.request("layer", { peer: this.peer, layer });
      this.confirmLayer();
    } catch {
      this.layer.value = before;
    }
  }

  private layerTimers: number[] = [];

  /**
   * A versão leve só é codificada depois que alguém a pede. Se o pedido chega
   * antes dela existir, o SFU cai para a cheia e não volta sozinho: repetir o
   * pedido quando ela já está chegando resolve.
   */
  private confirmLayer() {
    this.layerTimers.forEach(clearTimeout);
    const pc = this.pc;
    const layer = this.layer.value;
    this.layerTimers = [1500, 4000].map((ms) => window.setTimeout(() => {
      if (this.pc !== pc || this.layer.value !== layer) return;
      void this.request("layer", { peer: this.peer, layer }).catch(() => {});
    }, ms));
  }

  private async connect() {
    const run = ++this.run;
    clearTimeout(this.timer);
    this.pc?.close();
    const pc = (this.pc = new RTCPeerConnection({ iceServers: this.ice(), bundlePolicy: "max-bundle" }));
    this.status.value = "connecting";
    const stream = new MediaStream();
    pc.addEventListener("track", (e) => stream.addTrack(e.track));
    try {
      const { sdp } = await this.request("watch", { peer: this.peer, layer: this.layer.value });
      if (run !== this.run) return;
      await pc.setRemoteDescription({ type: "offer", sdp });
      const answer = await pc.createAnswer();
      answer.sdp = stereoOpus(answer.sdp ?? "");
      await pc.setLocalDescription(answer);
      await this.request("answer", { peer: this.peer, sdp: pc.localDescription!.sdp });
      await connected(pc);
      if (run !== this.run) return;
      this.stream.value = stream;
      this.status.value = "playing";
      if (this.layer.value === "h") this.confirmLayer();
      this.attempt = 0;
      pc.addEventListener("connectionstatechange", () => {
        if (pc.connectionState === "failed" && run === this.run) this.retry("A conexão de vídeo caiu");
      });
    } catch (e) {
      if (run === this.run) this.retry(e instanceof Error ? e.message : "Erro inesperado");
      else pc.close();
    }
  }

  private retry(error: string) {
    report("watch:error", { error, attempt: this.attempt });
    this.pc?.close();
    this.pc = null;
    this.stream.value = null;
    if (this.attempt >= MAX_RETRIES) {
      this.error.value = error;
      this.status.value = "failed";
      return;
    }
    this.status.value = "connecting";
    this.timer = window.setTimeout(() => void this.connect(), 500 * 2 ** this.attempt++);
  }
}
