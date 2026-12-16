/** Avatares: um BMP de 8x8 com 24 bits (3 bytes por pixel), gerado do nickname. */

const SIZE = 8;
const COLORS: [number, number][] = [
  [0xffd23f, 0x7a3b00], [0xff8a5b, 0x5c1230], [0xf2f7f2, 0x1d6f74], [0x9be564, 0x14532d],
  [0x8ec5ff, 0x1e2f7a], [0xffa8d5, 0x6b1450], [0xc9b6ff, 0x3b1d78], [0x7df0dc, 0x084f56],
];
const cache = new Map<string, string>();

export function avatar(nick: string): string {
  let url = cache.get(nick);
  if (!url) cache.set(nick, (url = `data:image/bmp;base64,${btoa(String.fromCharCode(...bmp(nick)))}`));
  return url;
}

export function bmp(nick: string): Uint8Array {
  const next = random(nick);
  const [ink, paper] = COLORS[next() % COLORS.length]!;
  // Metade esquerda sorteada e espelhada, para lembrar um rosto ou bicho.
  const rows = Array.from({ length: SIZE }, () => {
    const bits = next() >>> 8;
    return Array.from({ length: SIZE }, (_, x) => ((bits >> (x < 4 ? x : 7 - x)) & 1) === 1);
  });

  const file = new Uint8Array(54 + SIZE * SIZE * 3);
  const view = new DataView(file.buffer);
  view.setUint16(0, 0x4d42, true); // "BM"
  view.setUint32(2, file.length, true);
  view.setUint32(10, 54, true); // início dos pixels
  view.setUint32(14, 40, true); // tamanho do cabeçalho
  view.setInt32(18, SIZE, true);
  view.setInt32(22, -SIZE, true); // negativo: de cima para baixo
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true); // bits por pixel
  rows.flat().forEach((on, i) => {
    const c = on ? ink : paper;
    file.set([c & 255, (c >> 8) & 255, c >> 16], 54 + i * 3); // BGR
  });
  return file;
}

/** FNV-1a para a semente e xorshift para a sequência. */
function random(seed: string) {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(seed)) h = Math.imul(h ^ c, 0x01000193);
  h = h >>> 0 || 1;
  return () => {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return (h = h >>> 0);
  };
}

const GLYPHS = [
  ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
];
export const WORDMARK = GLYPHS.flatMap((g, i) =>
  g.flatMap((row, y) => [...row].flatMap((on, x) => (on === "1" ? [`M${i * 6 + x} ${y}h1v1h-1z`] : []))),
).join("");
