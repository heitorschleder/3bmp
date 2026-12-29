/**
 * Gera src/client/emojis.json, a lista do seletor de emojis, a partir do emojibase-data em português.
 * Rodar de novo quando atualizar o emojibase-data: `node scripts/emojis.ts`.
 *
 * Fica só o que o seletor usa (o emoji, o grupo e as palavras de busca), sem tons de pele, e só
 * emojis até a versão 15.0, que o Windows 11, o macOS e o Android atuais desenham.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isEmoji } from "../src/shared/protocol.ts";

const require = createRequire(import.meta.url);
type Entry = { emoji: string; label: string; tags?: string[]; group?: number; order?: number; version: number };
const data: Entry[] = JSON.parse(readFileSync(require.resolve("emojibase-data/pt/data.json"), "utf8"));

// Grupos do emojibase (o 2, "componentes", fica de fora), com os nomes que o seletor mostra.
const GROUPS: [number, string][] = [
  [0, "Carinhas e emoções"], [1, "Pessoas"], [3, "Animais e natureza"], [4, "Comida e bebida"],
  [5, "Viagens e lugares"], [6, "Atividades"], [7, "Objetos"], [8, "Símbolos"], [9, "Bandeiras"],
];
const MAX_VERSION = 15;

const plain = (s: string) => s.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const groups = GROUPS.map(([id, name]) => ({
  name,
  emojis: data
    .filter((e) => e.group === id && e.version <= MAX_VERSION && isEmoji(e.emoji))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    // [emoji, nome, palavras de busca já sem acento e em minúsculas]
    .map((e) => [e.emoji, e.label, plain([e.label, ...(e.tags ?? [])].join(" "))] as const),
}));

const out = new URL("../src/client/emojis.json", import.meta.url);
writeFileSync(out, JSON.stringify({ groups }));
console.log(`${groups.reduce((n, g) => n + g.emojis.length, 0)} emojis em ${groups.length} grupos`);
