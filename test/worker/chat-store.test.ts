import { expect, it } from "vitest";
import { Chat } from "../../src/worker/chat.ts";
import { memorySql } from "./sql.ts";

const mine = (me: string) => (author: string) => author === me;

it("edita a própria mensagem e marca como editada", () => {
  const c = new Chat(memorySql());
  const m = c.add("bate-papo", "ana", "Ana", null, "oi", null);
  expect(m.edited).toBe(null);
  expect(c.edit(m.id, " olá ", mine("ana"), 5)).toEqual({ text: "olá", edited: 5 });
  expect(c.recent().messages[0]).toMatchObject({ text: "olá", edited: 5 });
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
  expect(c.recent().messages).toEqual([]);
});

it("reações guardam a conta", () => {
  const c = new Chat(memorySql());
  const m = c.add("bate-papo", "ana", "Ana", null, "oi", null);
  expect(c.react(m.id, "👍", "beto")).toEqual([{ emoji: "👍", by: ["beto"] }]);
  expect(c.react(m.id, "👍", "caio")).toEqual([{ emoji: "👍", by: ["beto", "caio"] }]);
  expect(c.react(m.id, "👍", "beto")).toEqual([{ emoji: "👍", by: ["caio"] }]);
});
