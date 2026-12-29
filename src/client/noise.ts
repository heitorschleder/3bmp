/**
 * Supressão de ruído com IA, rodando no navegador (AudioWorklet + WebAssembly), antes de a voz sair.
 *
 * - GTCRN (padrão): rede mais nova. Nos testes com fala e cliques de teclado, zerou os cliques sem baixar a voz;
 *   trabalha a 16 kHz, então a voz perde o brilho acima de 8 kHz (qualidade de chamada de celular).
 * - RNNoise: rede da Xiph, a mesma do Jitsi. Voz cheia (48 kHz), mas só reduziu os cliques pela metade.
 *
 * Este arquivo só é baixado quando alguém entra na voz com um desses modos.
 */
import { GtcrnWorkletNode, RnnoiseWorkletNode, loadGtcrn, loadRnnoise } from "@sapphi-red/web-noise-suppressor";
import gtcrnWasm from "@sapphi-red/web-noise-suppressor/gtcrn.wasm?url";
import gtcrnWorklet from "@sapphi-red/web-noise-suppressor/gtcrnWorklet.js?url";
import rnnoiseWasm from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import rnnoiseSimdWasm from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";
import rnnoiseWorklet from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";

export type AiMode = "rnnoise" | "gtcrn";

const binaries = new Map<AiMode, Promise<ArrayBuffer>>();
const modules = new WeakMap<AudioContext, Map<AiMode, Promise<void>>>();

function binary(mode: AiMode) {
  let p = binaries.get(mode);
  if (!p) {
    p = mode === "rnnoise" ? loadRnnoise({ url: rnnoiseWasm, simdUrl: rnnoiseSimdWasm }) : loadGtcrn({ url: gtcrnWasm });
    p.catch(() => binaries.delete(mode));
    binaries.set(mode, p);
  }
  return p;
}

function module(ctx: AudioContext, mode: AiMode) {
  let byMode = modules.get(ctx);
  if (!byMode) modules.set(ctx, (byMode = new Map()));
  let p = byMode.get(mode);
  if (!p) {
    p = ctx.audioWorklet.addModule(mode === "rnnoise" ? rnnoiseWorklet : gtcrnWorklet);
    p.catch(() => byMode.delete(mode));
    byMode.set(mode, p);
  }
  return p;
}

/** O filtro pronto para ligar entre o microfone e a saída. `destroy` libera a memória do WebAssembly. */
export async function aiFilter(ctx: AudioContext, mode: AiMode): Promise<AudioWorkletNode & { destroy(): void }> {
  const [wasmBinary] = await Promise.all([binary(mode), module(ctx, mode)]);
  return mode === "rnnoise"
    ? new RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary })
    : new GtcrnWorkletNode(ctx, { maxChannels: 1, wasmBinary });
}
