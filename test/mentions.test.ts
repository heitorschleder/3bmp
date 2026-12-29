import { describe, expect, it } from "vitest";
import { findMentions, typingMention } from "../src/shared/mentions.ts";

const accounts = [{ id: "1", username: "ana" }, { id: "2", username: "heitor.s" }, { id: "3", username: "dignidade" }];
const who = (text: string) => findMentions(text, accounts).map((m) => [m.account, text.slice(m.start, m.end)]);

describe("marcações", () => {
  it("acha contas que existem, em qualquer caixa", () => {
    expect(who("oi @ana e @Dignidade")).toEqual([["1", "@ana"], ["3", "@Dignidade"]]);
    expect(who("@ninguem aqui")).toEqual([]);
  });
  it("tira a pontuação do fim, mas guarda ponto do meio do login", () => {
    expect(who("fala, @ana.")).toEqual([["1", "@ana"]]);
    expect(who("@heitor.s, bora?")).toEqual([["2", "@heitor.s"]]);
  });
  it("ignora e-mail e link", () => {
    expect(who("manda pra x@ana.com")).toEqual([]);
    expect(who("https://site.com/@ana e @ana")).toEqual([["1", "@ana"]]);
  });
  it("sabe o que está sendo digitado antes do cursor", () => {
    expect(typingMention("oi @an", 6)).toEqual({ start: 3, query: "an" });
    expect(typingMention("@", 1)).toEqual({ start: 0, query: "" });
    expect(typingMention("email@an", 8)).toBe(null);
    expect(typingMention("oi @ana tudo", 12)).toBe(null);
  });
});
