import { expect, it } from "vitest";
import { ALL_POWERS, POWERS } from "../../src/shared/powers.ts";
import { People } from "../../src/worker/people.ts";
import { memorySql } from "./sql.ts";

/** Ana é Admin; Beto é Moderador (cargos + silenciar); Caio não tem nada. */
function setup() {
  const p = new People(memorySql());
  p.makeAdmin("ana");
  const admin = p.tags().tags.find((t) => t.fixed)!;
  const mod = p.createTag(p.actor("ana"), "Moderador", "#3b82f6", POWERS.ROLES | POWERS.SILENCE);
  p.setTag(p.actor("ana"), "ana", "beto", mod, true);
  return { p, admin: admin.id, mod };
}

it("a tag Admin já existe, com todos os poderes", () => {
  const { p, admin } = setup();
  expect(p.tags().tags[0]).toMatchObject({ id: admin, name: "Admin", perms: ALL_POWERS, fixed: true });
  expect(p.actor("ana")).toEqual({ perms: ALL_POWERS, admin: true });
  expect(p.actor("beto")).toEqual({ perms: POWERS.ROLES | POWERS.SILENCE, admin: false });
});

it("tag comum qualquer um cria e põe", () => {
  const { p } = setup();
  const sniper = p.createTag(p.actor("caio"), "Sniper", "#22c55e", 0);
  p.setTag(p.actor("caio"), "caio", "ana", sniper, true);
  p.setTag(p.actor("caio"), "caio", "caio", sniper, true);
  expect(p.tags().assigned.caio).toEqual([sniper]);
});

it("sem gerenciar cargos não cria nem dá cargo", () => {
  const { p, mod } = setup();
  expect(() => p.createTag(p.actor("caio"), "Chefe", "#000000", POWERS.KICK)).toThrow("cargos");
  expect(() => p.setTag(p.actor("caio"), "caio", "caio", mod, true)).toThrow("cargos");
});

it("só dá poderes que tem, e não mexe nos próprios cargos", () => {
  const { p, mod } = setup();
  const beto = p.actor("beto");
  expect(() => p.createTag(beto, "Chefe", "#000000", POWERS.KICK)).toThrow("poderes que você tem");
  const helper = p.createTag(beto, "Ajudante", "#000000", POWERS.SILENCE);
  p.setTag(beto, "beto", "caio", helper, true);
  expect(() => p.setTag(beto, "beto", "beto", helper, true)).toThrow("próprios cargos");
  expect(() => p.setTag(beto, "beto", "beto", mod, false)).toThrow("próprios cargos");
  expect(() => p.updateTag(beto, helper, "Ajudante", "#000000", POWERS.KICK)).toThrow("poderes que você tem");
});

it("ninguém tranca o Admin para fora", () => {
  const { p, admin } = setup();
  const beto = p.actor("beto");
  expect(() => p.setTag(beto, "beto", "ana", admin, false)).toThrow("Admin");
  expect(() => p.setTag(beto, "beto", "beto", admin, true)).toThrow("Admin");
  expect(() => p.deleteTag(p.actor("ana"), admin)).toThrow("não pode ser apagada");
  expect(() => p.setTag(p.actor("ana"), "ana", "ana", admin, false)).toThrow("pelo menos um Admin");
  expect(p.lastAdmin("ana")).toBe(true);
  p.updateTag(p.actor("ana"), admin, "Chefia", "#ff0000", 0);
  expect(p.tags().tags[0]).toMatchObject({ name: "Chefia", perms: ALL_POWERS });
  const sniper = p.createTag(beto, "Sniper", "#22c55e", 0);
  const silencer = p.createTag(beto, "Silêncio", "#22c55e", POWERS.SILENCE);
  expect(() => p.setTag(beto, "beto", "ana", silencer, true)).toThrow("Admin");
  p.setTag(beto, "beto", "ana", sniper, true);
});

it("com o poder de avisos, o aviso fura a fila sem esperar", () => {
  const { p } = setup();
  p.post("caio", "Caio", null, "primeiro", false, 0);
  p.advance(0);
  p.post("duda", "Duda", null, "segundo", false, 0);
  expect(() => p.post("caio", "Caio", null, "de novo", false, 1000)).toThrow("outro aviso");
  p.post("ana", "Ana", null, "urgente", true, 1000);
  p.post("ana", "Ana", null, "urgente 2", true, 1000);
  expect(p.advance(1000).banner).toMatchObject({ current: { text: "primeiro" }, queued: 3 });
  p.drop();
  expect(p.advance(2000).banner.current?.text).toBe("urgente");
  p.drop();
  expect(p.advance(3000).banner.current?.text).toBe("urgente 2");
  p.forget("duda");
  p.drop();
  expect(p.advance(4000).banner.current).toBe(null);
});

it("o Admin de bancos antigos (255) ganha o poder Gerenciar cassino ao reabrir", () => {
  const sql = memorySql();
  const p = new People(sql);
  p.makeAdmin("ana");
  sql.exec(`UPDATE tags SET perms = 255 WHERE fixed = 1`);
  const reopened = new People(sql);
  expect(reopened.tags().tags.find((t) => t.fixed)).toMatchObject({ perms: ALL_POWERS });
  expect(reopened.actor("ana")).toEqual({ perms: ALL_POWERS, admin: true });
  expect(reopened.actor("ana").perms & POWERS.CASINO).toBe(POWERS.CASINO);
});
