/** Avatares: um BMP de 8x8 com 24 bits (3 bytes por pixel), gerado do nickname. */

const SIZE = 8;
/** Metais e pátinas, para combinar com o brasão e ainda distinguir as pessoas. */
const COLORS: [number, number][] = [
  [0xd6d1c7, 0x2a2a2a], [0xd9a066, 0x3a2414], [0xb8c4cc, 0x1f2a33], [0x9fbf9a, 0x1e2e1f],
  [0xe0b84f, 0x332810], [0xc98a7d, 0x3a1d18], [0xa9a3c9, 0x24213a], [0x8fc2b8, 0x16302c],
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
