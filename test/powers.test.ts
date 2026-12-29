import { expect, it } from "vitest";
import { ALL_POWERS, POWERS, actorOf, may, powersOf, roleColor } from "../src/shared/powers.ts";
import type { Tag } from "../src/shared/protocol.ts";

const tags: Tag[] = [
  { id: 1, name: "Admin", color: "#e11d48", perms: ALL_POWERS, fixed: true },
  { id: 2, name: "Sniper", color: "#22c55e", perms: 0, fixed: false },
  { id: 3, name: "Mod", color: "#3b82f6", perms: POWERS.KICK | POWERS.SILENCE, fixed: false },
  { id: 4, name: "Avisos", color: "#eab308", perms: POWERS.BANNER, fixed: false },
];
const assigned = { ana: [1], beto: [2, 4, 3], caio: [2] };

it("soma os poderes das tags", () => {
  expect(powersOf(tags, assigned, "beto")).toBe(POWERS.KICK | POWERS.SILENCE | POWERS.BANNER);
  expect(powersOf(tags, assigned, "caio")).toBe(0);
  expect(powersOf(tags, assigned, "ninguem")).toBe(0);
});

it("ninguém sem Admin age contra um Admin", () => {
  const beto = actorOf(tags, assigned, "beto");
  expect(may(beto, POWERS.KICK, { admin: true })).toBe(false);
  expect(may(beto, POWERS.KICK, { admin: false })).toBe(true);
  expect(may(beto, POWERS.MOVE, { admin: false })).toBe(false);
  const ana = actorOf(tags, assigned, "ana");
  expect(ana).toEqual({ perms: ALL_POWERS, admin: true });
  expect(may(ana, POWERS.ACCOUNTS, { admin: true })).toBe(true);
  expect(may({ perms: 0, admin: true }, POWERS.EDIT)).toBe(true);
});

it("a cor do nome vem do cargo criado primeiro", () => {
  expect(roleColor(tags, assigned, "beto")).toBe("#3b82f6");
  expect(roleColor(tags, assigned, "caio")).toBe(null);
  expect(roleColor(tags, assigned, "ana")).toBe("#e11d48");
});
