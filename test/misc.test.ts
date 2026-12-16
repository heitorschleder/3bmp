import { expect, it } from "vitest";
import { bmp } from "../src/client/bitmap.ts";
import { cleanNick, NICK_MAX } from "../src/shared/protocol.ts";

it("gera um BMP válido e estável por nickname", () => {
  const file = bmp("Ana");
  expect(String.fromCharCode(file[0]!, file[1]!)).toBe("BM");
  expect(file).toHaveLength(54 + 8 * 8 * 3);
  expect(bmp("Ana")).toEqual(file);
  expect(bmp("Beto")).not.toEqual(file);
});

it("limpa o nickname", () => {
  expect(cleanNick("  Zé \n  da   Silva ")).toBe("Zé da Silva");
  expect(cleanNick("​‮")).toBe("");
  expect(cleanNick(42)).toBe("");
  expect([...cleanNick("😀".repeat(50))]).toHaveLength(NICK_MAX);
});
