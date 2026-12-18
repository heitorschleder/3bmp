import { PRESETS, type CodecName, type Settings } from "./quality";

const CONTENT_TYPES: [CodecName, string][] = [
  // O perfil que o SFU da Cloudflare aceita: perguntar pelo High daria uma resposta que não vale lá.
  ["H264", "video/H264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f"],
  ["VP9", "video/VP9"],
  ["AV1", "video/AV1"],
];

/**
 * Escolhe o codec mais barato nesta máquina: o primeiro que o navegador diz
 * codificar por hardware. Sem nenhum, H.264 ainda é o mais leve em software e
 * o que mais aparelhos decodificam por hardware.
 */
export async function pickCodec({ codec, preset }: Settings): Promise<CodecName> {
  if (codec !== "auto") return codec;
  const { width, height, fps: framerate, bitrate } = PRESETS[preset];
  for (const [name, contentType] of CONTENT_TYPES) {
    try {
      const info = await navigator.mediaCapabilities.encodingInfo({
        type: "webrtc",
        video: { contentType, width, height, framerate, bitrate },
      });
      if (info.supported && info.powerEfficient) return name;
    } catch {
      // Navegador sem suporte à consulta para WebRTC.
    }
  }
  return "H264";
}
