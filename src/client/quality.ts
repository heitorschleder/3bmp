/** Regras de qualidade: funções puras, sem tocar no navegador. */
import type { Layer } from "../shared/protocol";

export const PRESETS = {
  "720p30": { label: "720p, 30 fps", height: 720, width: 1280, fps: 30, bitrate: 2_500_000 },
  "1080p30": { label: "1080p, 30 fps", height: 1080, width: 1920, fps: 30, bitrate: 4_000_000 },
  "1080p60": { label: "1080p, 60 fps", height: 1080, width: 1920, fps: 60, bitrate: 6_000_000 },
  "1440p60": { label: "1440p, 60 fps", height: 1440, width: 2560, fps: 60, bitrate: 10_000_000 },
} as const;
export type Preset = keyof typeof PRESETS;

export type Content = "text" | "motion";
export type CodecName = "H264" | "VP9" | "AV1" | "VP8";
export type CodecChoice = "auto" | Exclude<CodecName, "VP8">;

export interface Settings {
  preset: Preset;
  content: Content;
  audio: boolean;
  /** Entrada de áudio a usar no lugar do som da tela (id do dispositivo); vazio usa o da tela. */
  audioSource: string;
  /** Pede o som da tela do jeito mais simples, sem opções extras (para sistemas que recusam o pedido completo). */
  plainAudio?: boolean;
  codec: CodecChoice;
  light: boolean;
}

export const DEFAULTS: Settings = {
  preset: "1080p30", content: "text", audio: false, audioSource: "", codec: "auto", light: false,
};

export function parseSettings(raw: string | null): Settings {
  let s: Partial<Settings> = {};
  try {
    s = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // Preferência corrompida: usa o padrão.
  }
  return {
    preset: s.preset && s.preset in PRESETS ? s.preset : DEFAULTS.preset,
    content: s.content === "motion" ? "motion" : "text",
    audio: s.audio === true,
    audioSource: typeof s.audioSource === "string" ? s.audioSource.slice(0, 200) : "",
    codec: s.codec === "H264" || s.codec === "VP9" || s.codec === "AV1" ? s.codec : "auto",
    light: s.light === true,
  };
}

/** Limites pedidos à captura: reduzir aqui evita processar pixels que seriam descartados depois. */
export function captureConstraints({ preset }: Settings): MediaTrackConstraints {
  const p = PRESETS[preset];
  return { width: { max: p.width }, height: { max: p.height }, frameRate: { ideal: p.fps, max: p.fps } };
}

export interface EncodingLimits {
  active: boolean;
  maxBitrate: number;
  maxFramerate: number;
  scaleResolutionDownBy: number;
}

/**
 * Limites do encoder para uma camada, dado quem está assistindo.
 *
 * Sem espectadores a camada cheia cai para ~1 fps em miniatura em vez de parar:
 * o SFU descarta tracks que ficam 30 s sem pacotes, e assim a volta é imediata.
 * A versão leve só é codificada enquanto alguém a estiver usando.
 */
export function encodingLimits(layer: Layer, { preset }: Settings, watched: ReadonlySet<Layer>): EncodingLimits {
  const p = PRESETS[preset];
  if (layer === "h") {
    return {
      active: watched.has("h"),
      maxBitrate: Math.round(p.bitrate / 5),
      maxFramerate: Math.min(p.fps, 30),
      scaleResolutionDownBy: 2,
    };
  }
  if (!watched.has("f")) return { active: true, maxBitrate: 50_000, maxFramerate: 1, scaleResolutionDownBy: 8 };
  return { active: true, maxBitrate: p.bitrate, maxFramerate: p.fps, scaleResolutionDownBy: 1 };
}

/** Coloca o codec escolhido primeiro e mantém os demais como alternativa. */
export function orderCodecs<T extends { mimeType: string; sdpFmtpLine?: string }>(codecs: T[], first: CodecName): T[] {
  const score = (c: T) => {
    if (c.mimeType.toLowerCase() !== `video/${first.toLowerCase()}`) return 0;
    const fmtp = c.sdpFmtpLine ?? "";
    if (first === "H264") {
      // O SFU da Cloudflare só aceita o perfil Constrained Baseline (42e0..). Ele vem primeiro para
      // o desenvolvimento local negociar o mesmo que a produção; os outros ficam de reserva.
      const profile = fmtp.match(/profile-level-id=([0-9a-f]{4})/i)?.[1]?.toLowerCase();
      return 1 + (profile === "42e0" ? 100 : 0) + (fmtp.includes("packetization-mode=1") ? 1000 : 0);
    }
    // Perfil 0 de VP9/AV1 (8 bits) é o que tem aceleração na maioria das placas.
    return /profile(-id)?=[1-9]/.test(fmtp) ? 1 : 2;
  };
  return codecs
    .map((c, i) => ({ c, i, s: score(c) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(({ c }) => c);
}

/** Acrescenta (ou troca) parâmetros do Opus no SDP. */
export function opusParams(sdp: string, params: Record<string, string | number>): string {
  const pt = sdp.match(/^a=rtpmap:(\d+) opus\/48000/im)?.[1];
  if (!pt) return sdp;
  const fmtp = new RegExp(`^(a=fmtp:${pt} )([^\\r\\n]*)`, "m");
  const merge = (current: string) => {
    const map = new Map(current.split(";").filter(Boolean).map((kv) => {
      const [k, ...v] = kv.trim().split("=");
      return [k!, v.join("=")] as [string, string];
    }));
    for (const [k, v] of Object.entries(params)) map.set(k, String(v));
    return [...map].map(([k, v]) => `${k}=${v}`).join(";");
  };
  if (!fmtp.test(sdp)) {
    return sdp.replace(new RegExp(`^(a=rtpmap:${pt} [^\\r\\n]*)`, "m"), `$1\r\na=fmtp:${pt} ${merge("")}`);
  }
  return sdp.replace(fmtp, (_line, head: string, current: string) => `${head}${merge(current)}`);
}

/** O WebRTC assume Opus mono se o SDP não disser o contrário. */
export const stereoOpus = (sdp: string) => opusParams(sdp, { stereo: 1, "sprop-stereo": 1 });

/**
 * Voz: mono, até 40 kbps e DTX, que quase não envia nada no silêncio. O DTX
 * ainda manda um pacote a cada 400 ms, o bastante para o SFU não descartar a
 * track de quem ficou mutado.
 */
export const voiceOpus = (sdp: string) => opusParams(sdp, { usedtx: 1, maxaveragebitrate: 40_000, useinbandfec: 1 });

/** Acima disso, um upload fraco engasgaria no primeiro segundo. */
const MAX_START_KBPS = 2500;

/**
 * Diz ao Chrome com quanta banda começar. Sem isso ele parte de ~300 kbps e o
 * encoder por hardware leva de 5 a 7 segundos para sair de 1 fps em 1080p.
 * Os demais navegadores ignoram o parâmetro.
 */
export function withStartBitrate(sdp: string, { preset }: Settings): string {
  const kbps = Math.min(MAX_START_KBPS, PRESETS[preset].bitrate / 1000);
  return sdp
    .split(/(?=^m=)/m)
    .map((section) =>
      section.startsWith("m=video")
        ? section.replace(/^a=fmtp:\d+ (?!apt=)[^\r\n]*/gm, (line) => `${line};x-google-start-bitrate=${kbps}`)
        : section)
    .join("");
}
