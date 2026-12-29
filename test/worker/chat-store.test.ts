import { expect, it } from "vitest";
import { Chat } from "../../src/worker/chat.ts";
import { dmChannel } from "../../src/shared/protocol.ts";
import { memorySql } from "./sql.ts";

const mine = (me: string) => (author: string) => author === me;

it("edita a própria mensagem e marca como editada", () => {
  const c = new Chat(memorySql());
  const m = c.add("bate-papo", "ana", "Ana", null, "oi", null);
  expect(m.edited).toBe(null);
  expect(c.edit(m.id, " olá ", mine("ana"), 5)).toEqual({ text: "olá", edited: 5 });
  expect(c.recent("aaaaaaaaaaaa").messages[0]).toMatchObject({ text: "olá", edited: 5 });
  expect(() => c.edit(m.id, "hack", mine("beto"))).toThrow("não pode editar");
  expect(() => c.edit(m.id, "  ", mine("ana"))).toThrow("vazia");
  expect(() => c.edit(999, "x", mine("ana"))).toThrow("apagada");
});

it("apaga a própria ou, com permissão, a de outros", () => {
  const c = new Chat(memorySql());
  const a = c.add("bate-papo", "ana", "Ana", null, "um", null);
  const b = c.add("bate-papo", "ana", "Ana", null, "dois", null);
  expect(c.remove(a.id, mine("beto"))).toBe(false);
  expect(c.remove(a.id, () => true)).toBe(true);
  expect(c.remove(b.id, mine("ana"))).toBe(true);
  expect(c.recent("aaaaaaaaaaaa").messages).toEqual([]);
});

it("reações guardam a conta", () => {
  const c = new Chat(memorySql());
  const m = c.add("bate-papo", "ana", "Ana", null, "oi", null);
  expect(c.react(m.id, "👍", "beto")).toEqual([{ emoji: "👍", by: ["beto"] }]);
  expect(c.react(m.id, "👍", "caio")).toEqual([{ emoji: "👍", by: ["beto", "caio"] }]);
  expect(c.react(m.id, "👍", "beto")).toEqual([{ emoji: "👍", by: ["caio"] }]);
});

it("conversa privada só vem para as duas contas", () => {
  const c = new Chat(memorySql());
  const [ana, beto, caio] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc"];
  c.add(dmChannel(beto, ana), ana, "Ana", null, "segredo", null);
  c.add("bate-papo", caio, "Caio", null, "oi", null);
  expect(c.recent(beto).messages.map((m) => m.text)).toEqual(["oi", "segredo"]);
  expect(c.recent(caio).messages.map((m) => m.text)).toEqual(["oi"]);
  expect(c.channelOf(1)).toBe("dm:aaaaaaaaaaaa:bbbbbbbbbbbb");
});

it("busca nos canais e só nas conversas privadas da própria pessoa", () => {
  const c = new Chat(memorySql());
  const [ana, beto, caio] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb", "cccccccccccc"];
  c.add("bate-papo", caio, "Caio", null, "Bora jogar CS hoje?", null);
  c.add(dmChannel(ana, beto), ana, "Ana", null, "o CS de hoje é às 20h", null);
  c.add("Partida", beto, "Beto", null, "100% pronto", null);
  expect(c.search("cs HOJE", beto).map((m) => m.text)).toEqual(["o CS de hoje é às 20h", "Bora jogar CS hoje?"]);
  expect(c.search("cs hoje", caio).map((m) => m.text)).toEqual(["Bora jogar CS hoje?"]);
  expect(c.search("0%", caio).map((m) => m.text)).toEqual(["100% pronto"]);
  expect(c.search("%", caio).map((m) => m.text)).toEqual(["100% pronto"]);
  expect(c.search("_", caio)).toEqual([]);
});

it("busca sem ligar para acento nem maiúscula", () => {
  const c = new Chat(memorySql());
  c.add("bate-papo", "aaaaaaaaaaaa", "Ana", null, "AMANHÃ tem Partida às 20h", null);
  expect(c.search("amanha partida", "bbbbbbbbbbbb").map((m) => m.text)).toEqual(["AMANHÃ tem Partida às 20h"]);
  expect(c.search("Às", "bbbbbbbbbbbb")).toHaveLength(1);
});
