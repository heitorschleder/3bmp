import { expect, it } from "vitest";
import { ROOM_ID } from "../src/shared/protocol.ts";
import { createRoomId, isRoomId, same } from "../src/worker/access.ts";

const keys = { secret: "s".repeat(40), password: "senha" };

it("aceita só ids assinados com a senha e o segredo atuais", async () => {
  const id = await createRoomId(keys);
  expect(id).toMatch(ROOM_ID);
  expect(await isRoomId(id, keys)).toBe(true);
  expect(await isRoomId(id, { ...keys, password: "outra" })).toBe(false);
  expect(await isRoomId(id, { ...keys, secret: "outro" })).toBe(false);
  expect(await isRoomId((id[0] === "a" ? "b" : "a") + id.slice(1), keys)).toBe(false);
  expect(await isRoomId("a".repeat(24), keys)).toBe(false);
});

it("compara senhas", async () => {
  expect(await same("abc", "abc")).toBe(true);
  expect(await same("abc", "abcd")).toBe(false);
  expect(await same("", "abc")).toBe(false);
});
