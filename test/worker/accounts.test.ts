import { describe, expect, it } from "vitest";
import { Accounts } from "../../src/worker/accounts.ts";
import { memorySql } from "./sql.ts";

const DAY = 24 * 60 * 60 * 1000;
const fresh = () => new Accounts(memorySql());

describe("contas", () => {
  it("cadastra e entra", async () => {
    const a = fresh();
    const ana = await a.register("ana", "senha-boa-1", "Ana");
    expect(ana).toMatchObject({ username: "ana", nick: "Ana", avatar: null, silenced: false });
    expect((await a.login("ana", "senha-boa-1")).id).toBe(ana.id);
    await expect(a.login("ana", "errada123")).rejects.toThrow("Usuário ou senha incorretos");
    await expect(a.login("ninguem", "errada123")).rejects.toThrow("Usuário ou senha incorretos");
  });

  it("recusa usuário, senha e apelido inválidos ou repetidos", async () => {
    const a = fresh();
    await a.register("ana", "senha-boa-1", "Ana");
    await expect(a.register("ana", "senha-boa-1", "Outra")).rejects.toThrow("usuário já existe");
    await expect(a.register("beto", "senha-boa-1", "ANA")).rejects.toThrow("apelido");
    await expect(a.register("b", "senha-boa-1", "Beto")).rejects.toThrow("Usuário");
    await expect(a.register("beto", "curta", "Beto")).rejects.toThrow("8");
    const beto = await a.register("beto", "senha-boa-1", "Beto");
    expect(() => a.setNick(beto.id, "ana")).toThrow("apelido");
    expect(a.setNick(beto.id, "Betão").nick).toBe("Betão");
  });

  it("bloqueia depois de 5 erros por 15 minutos", async () => {
    const a = fresh();
    await a.register("ana", "senha-boa-1", "Ana");
    const t = 1_000_000;
    for (let i = 0; i < 5; i++) await expect(a.login("ana", "errada123", t)).rejects.toThrow();
    await expect(a.login("ana", "senha-boa-1", t + 1000)).rejects.toThrow("Muitas tentativas");
    expect((await a.login("ana", "senha-boa-1", t + 15 * 60_000 + 1)).username).toBe("ana");
  });

  it("sessão dura 90 dias e renova na metade", async () => {
    const a = fresh();
    const ana = await a.register("ana", "senha-boa-1", "Ana");
    const token = await a.openSession(ana.id, 0);
    expect(await a.session(token, DAY)).toMatchObject({ account: { id: ana.id }, renew: false });
    expect((await a.session(token, 50 * DAY))?.renew).toBe(true);
    // Renovada no dia 50: vale até o dia 140.
    expect(await a.session(token, 139 * DAY)).not.toBe(null);
    expect(await a.session(token, 230 * DAY)).toBe(null);
    const old = await a.openSession(ana.id, 0);
    expect(await a.session(old, 91 * DAY)).toBe(null);
    expect(await a.session("inventado", DAY)).toBe(null);
  });

  it("senha nova derruba as sessões", async () => {
    const a = fresh();
    const ana = await a.register("ana", "senha-boa-1", "Ana");
    const token = await a.openSession(ana.id);
    const password = await a.resetPassword(ana.id);
    expect(password).toHaveLength(12);
    expect(await a.session(token)).toBe(null);
    expect((await a.login("ana", password)).id).toBe(ana.id);
    await expect(a.changePassword(ana.id, "errada123", "outra-senha")).rejects.toThrow("atual");
    await a.changePassword(ana.id, password, "outra-senha");
    expect((await a.login("ana", "outra-senha")).id).toBe(ana.id);
  });

  it("prisão fica gravada e conta as idas, sem somar quem já está preso", async () => {
    const a = fresh();
    const ana = await a.register("ana", "senha-boa-1", "Ana");
    expect(a.get(ana.id)).toMatchObject({ jailed: false, jailCount: 0 });
    a.setJailed(ana.id, true);
    a.setJailed(ana.id, true);
    expect(a.get(ana.id)).toMatchObject({ jailed: true, jailCount: 1 });
    a.setJailed(ana.id, false);
    a.setJailed(ana.id, true);
    expect(a.get(ana.id)).toMatchObject({ jailed: true, jailCount: 2 });
    const until = a.get(ana.id)!.jailedUntil;
    expect(until - Date.now()).toBeGreaterThan(14_000);
    expect(until - Date.now()).toBeLessThanOrEqual(15_000);
    a.setJailed(ana.id, false);
    expect(a.get(ana.id)!.jailedUntil).toBe(0);
  });

  it("solta quem cumpriu os 15 s, guardando o canal de onde saiu", async () => {
    const a = fresh();
    const ana = await a.register("ana", "senha-boa-1", "Ana");
    const beto = await a.register("beto", "senha-boa-1", "Beto");
    expect(a.nextRelease()).toBeNull();
    a.setJailed(ana.id, true, "Partida 2", 1000);
    a.setJailed(beto.id, true, null, 5000);
    expect(a.nextRelease()).toBe(16_000);
    expect(a.dueReleases(15_999)).toEqual([]);
    expect(a.dueReleases(16_000)).toEqual([{ id: ana.id, from: "Partida 2" }]);
    a.setJailed(ana.id, false);
    expect(a.nextRelease()).toBe(20_000);
    expect(a.dueReleases(20_000)).toEqual([{ id: beto.id, from: null }]);
    // Presa de novo sem canal: não volta para o canal da vez anterior.
    a.setJailed(ana.id, true, null, 30_000);
    expect(a.dueReleases(45_000)).toContainEqual({ id: ana.id, from: null });
  });

  it("silêncio fica gravado e conta removida some", async () => {
    const a = fresh();
    const ana = await a.register("ana", "senha-boa-1", "Ana");
    a.setSilenced(ana.id, true);
    expect(a.get(ana.id)?.silenced).toBe(true);
    const token = await a.openSession(ana.id);
    a.remove(ana.id);
    expect(a.get(ana.id)).toBe(null);
    expect(await a.session(token)).toBe(null);
    expect(a.all()).toEqual([]);
  });
});

it("recusa login com maiúscula no cadastro, mas entra com qualquer caixa", async () => {
  const a = fresh();
  await expect(a.register("Heitor", "senha-boa-1", "Heitor")).rejects.toThrow("só letras minúsculas");
  await expect(a.register("heitor", "Qualquer Coisa! ç 😀", "Heitor")).resolves.toMatchObject({ username: "heitor" });
  await expect(a.login("HEITOR", "Qualquer Coisa! ç 😀")).resolves.toBeTruthy();
});
