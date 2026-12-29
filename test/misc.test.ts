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

it("converte o atalho do microfone para o formato do Electron", async () => {
  const { accelerator } = await import("../src/client/accelerator.ts");
  const key = (code: string, mods: Partial<Record<"ctrl" | "alt" | "shift" | "meta", boolean>> = {}) =>
    ({ code, ctrl: false, alt: false, shift: false, meta: false, ...mods });
  expect(accelerator(key("F8"))).toBe("F8");
  expect(accelerator(key("KeyM", { ctrl: true, shift: true }))).toBe("Control+Shift+M");
  expect(accelerator(key("Digit5", { alt: true }))).toBe("Alt+5");
  expect(accelerator(key("Numpad0"))).toBe("num0");
  expect(accelerator(key("Backquote"))).toBe("`");
  expect(accelerator(key("IntlRo"))).toBe(null);
});
