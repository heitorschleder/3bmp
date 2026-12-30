import { beforeEach, describe, expect, it } from "vitest";
import { Wallets } from "../../src/worker/casino/wallets";
import { memorySql } from "./sql";

const ALL = ["ana", "beto", "caio"];
const NICKS = new Map([["ana", "Ana"], ["beto", "Beto"], ["caio", "Caio"]]);

let sql: SqlStorage;
let wallets: Wallets;
beforeEach(() => {
  sql = memorySql();
  wallets = new Wallets(sql);
});

const fresh = (account: string) => ({ account, chips: 1000, debt: 0, loans: 0, best: 0 });

describe("começo, débito e crédito", () => {
  it("cria a carteira com 1.000 na primeira temporada", () => {
    expect(wallets.season()).toBe(1);
    expect(wallets.get("ana")).toEqual(fresh("ana"));
  });

  it("nunca deixa as fichas negativas", () => {
    expect(() => wallets.debit("ana", 1001)).toThrow("Fichas insuficientes. Peça um empréstimo.");
    wallets.debit("ana", 600);
    expect(() => wallets.debit("ana", 600)).toThrow("Fichas insuficientes");
    expect(wallets.get("ana").chips).toBe(400);
    wallets.debit("ana", 400);
    expect(wallets.get("ana").chips).toBe(0);
  });

  it("recusa valores que não são inteiros positivos", () => {
    for (const bad of [0, -100, 1.5, NaN, Infinity, "10" as unknown as number]) {
      expect(() => wallets.debit("ana", bad)).toThrow("Valor inválido");
      expect(() => wallets.credit("ana", bad)).toThrow("Valor inválido");
    }
    expect(wallets.get("ana")).toEqual(fresh("ana"));
  });

  it("credita e só atualiza o maior prêmio quando ele vem junto", () => {
    wallets.credit("ana", 500);
    expect(wallets.get("ana")).toMatchObject({ chips: 1500, best: 0 });
    wallets.credit("ana", 200, 100);
    wallets.credit("ana", 100, 50);
    expect(wallets.get("ana")).toMatchObject({ chips: 1800, best: 100 });
  });

  it("recusa prêmio que não é inteiro de zero para cima", () => {
    for (const bad of [-1, 1.5, NaN, Infinity, "10" as unknown as number]) {
      expect(() => wallets.credit("ana", 100, bad)).toThrow("Valor inválido");
    }
    expect(wallets.get("ana")).toEqual(fresh("ana"));
    wallets.credit("ana", 100, 0);
    expect(wallets.get("ana")).toMatchObject({ chips: 1100, best: 0 });
  });

  it("guarda as carteiras no banco", () => {
    wallets.debit("ana", 10);
    expect(new Wallets(sql).get("ana").chips).toBe(990);
  });
});

describe("empréstimo, pagamento e perdão", () => {
  it("empresta 1.000 sem mudar o saldo", () => {
    expect(wallets.loan("ana")).toEqual({ account: "ana", chips: 2000, debt: 1000, loans: 1, best: 0 });
    expect(wallets.ranking(["ana"]).rows[0]!.balance).toBe(1000);
  });

  it("paga 1.000 da dívida", () => {
    wallets.loan("ana");
    wallets.loan("ana");
    expect(wallets.repay("ana")).toEqual({ account: "ana", chips: 2000, debt: 1000, loans: 2, best: 0 });
  });

  it("recusa pagar sem dívida ou sem fichas", () => {
    expect(() => wallets.repay("ana")).toThrow("Você não deve nada");
    wallets.loan("ana");
    wallets.debit("ana", 1001);
    expect(() => wallets.repay("ana")).toThrow("Fichas insuficientes");
    expect(wallets.get("ana")).toMatchObject({ chips: 999, debt: 1000 });
  });

  it("perdoa a dívida inteira sem mexer nas fichas", () => {
    wallets.loan("ana");
    expect(wallets.forgive("ana")).toBe(1000);
    expect(wallets.get("ana")).toMatchObject({ chips: 2000, debt: 0, loans: 1 });
    expect(wallets.forgive("ana")).toBe(0);
  });
});

describe("ranking", () => {
  it("ordena por saldo, inclui quem não tem carteira e não grava nada", () => {
    wallets.credit("beto", 500);
    wallets.loan("caio");
    wallets.debit("caio", 1500);
    const ranking = wallets.ranking(ALL);
    expect(ranking.season).toBe(1);
    expect(ranking.rows.map((r) => [r.account, r.balance])).toEqual([["beto", 1500], ["ana", 1000], ["caio", -500]]);
    expect(ranking.rows[1]).toEqual({ ...fresh("ana"), balance: 1000 });
    // Os títulos só mudam em titles(): o ranking lê o que está gravado.
    expect(ranking).toMatchObject({ richest: null, paspalho: null });
    expect(sql.exec(`SELECT * FROM casino_wallets WHERE account = 'ana'`).toArray()).toEqual([]);
    wallets.titles(ALL);
    expect(wallets.ranking(ALL)).toMatchObject({ richest: "beto", paspalho: "caio" });
  });
});

describe("títulos", () => {
  it("ninguém tem título com todos empatados", () => {
    expect(wallets.titles(ALL)).toEqual({ richest: null, paspalho: null, changed: [] });
  });

  it("precisa de pelo menos duas contas", () => {
    wallets.credit("ana", 500);
    expect(wallets.titles(["ana"])).toEqual({ richest: null, paspalho: null, changed: [] });
  });

  it("fica com quem já tinha no empate e muda quando alguém passa", () => {
    wallets.credit("ana", 500);
    expect(wallets.titles(ALL)).toEqual({ richest: "ana", paspalho: null, changed: ["richest"] });
    wallets.credit("beto", 500);
    // Caio fica sozinho embaixo; Ana continua a mais rica apesar do empate.
    expect(wallets.titles(ALL)).toEqual({ richest: "ana", paspalho: "caio", changed: ["paspalho"] });
    wallets.debit("ana", 100);
    expect(wallets.titles(ALL)).toEqual({ richest: "beto", paspalho: "caio", changed: ["richest"] });
  });

  it("vale o mesmo para o PASPALHO", () => {
    wallets.debit("caio", 100);
    expect(wallets.titles(ALL)).toEqual({ richest: null, paspalho: "caio", changed: ["paspalho"] });
    wallets.debit("beto", 100);
    expect(wallets.titles(ALL)).toEqual({ richest: "ana", paspalho: "caio", changed: ["richest"] });
    wallets.debit("beto", 100);
    expect(wallets.titles(ALL)).toEqual({ richest: "ana", paspalho: "beto", changed: ["paspalho"] });
  });

  it("some quando o empate não inclui o dono", () => {
    wallets.credit("ana", 500);
    wallets.titles(ALL);
    wallets.credit("beto", 900);
    wallets.credit("caio", 900);
    expect(wallets.titles(ALL)).toEqual({ richest: null, paspalho: "ana", changed: ["richest", "paspalho"] });
  });

  it("somem quando todos ficam empatados, mesmo tendo dono", () => {
    wallets.credit("ana", 500);
    wallets.debit("beto", 500);
    expect(wallets.titles(["ana", "beto"])).toEqual({ richest: "ana", paspalho: "beto", changed: ["richest", "paspalho"] });
    wallets.debit("ana", 500);
    wallets.credit("beto", 500);
    expect(wallets.titles(["ana", "beto"])).toEqual({ richest: null, paspalho: null, changed: ["richest", "paspalho"] });
    expect(wallets.ranking(["ana", "beto"])).toMatchObject({ richest: null, paspalho: null });
  });

  it("some quando o dono sai da lista", () => {
    wallets.credit("ana", 500);
    wallets.titles(ALL);
    expect(wallets.titles(["beto", "caio"])).toEqual({ richest: null, paspalho: null, changed: ["richest"] });
  });
});

describe("temporadas", () => {
  it("grava o hall e zera tudo na temporada nova", () => {
    wallets.credit("ana", 500, 500);
    wallets.loan("caio");
    wallets.debit("caio", 1500);
    const before = Date.now();
    // Sem chamar titles() antes: a temporada confere os títulos sozinha.
    const entry = wallets.newSeason(NICKS, ALL);
    expect(entry).toEqual({
      season: 1, ended: expect.any(Number),
      champion: { account: "ana", nick: "Ana", balance: 1500 },
      paspalho: { account: "caio", nick: "Caio", balance: -500 },
    });
    expect(entry.ended).toBeGreaterThanOrEqual(before);
    expect(wallets.hall()).toEqual([entry]);
    expect(wallets.season()).toBe(2);
    expect(new Wallets(sql).season()).toBe(2);
    expect(wallets.get("ana")).toEqual(fresh("ana"));
    expect(wallets.get("caio")).toEqual(fresh("caio"));
    expect(wallets.ranking(ALL)).toMatchObject({ season: 2, richest: null, paspalho: null });
    expect(wallets.titles(ALL)).toEqual({ richest: null, paspalho: null, changed: [] });
    // Os dados da temporada anterior continuam no banco.
    expect(sql.exec(`SELECT chips FROM casino_wallets WHERE season = 1 AND account = 'ana'`).one()).toEqual({ chips: 1500 });
  });

  it("sem campeão nem PASPALHO quando todos empatam, com o hall do mais novo ao mais antigo", () => {
    expect(wallets.newSeason(NICKS, ALL)).toMatchObject({ season: 1, champion: null, paspalho: null });
    wallets.newSeason(NICKS, ALL);
    expect(wallets.hall().map((e) => e.season)).toEqual([2, 1]);
    expect(wallets.hall()[1]).toMatchObject({ champion: null, paspalho: null });
  });
});

describe("conta removida", () => {
  it("apaga carteiras e títulos, mas o hall fica", () => {
    wallets.credit("ana", 500);
    const entry = wallets.newSeason(NICKS, ALL);
    wallets.credit("ana", 500);
    wallets.titles(ALL);
    wallets.remove("ana");
    expect(sql.exec(`SELECT * FROM casino_wallets WHERE account = 'ana'`).toArray()).toEqual([]);
    expect(wallets.ranking(["beto", "caio"]).richest).toBeNull();
    expect(wallets.hall()).toEqual([entry]);
  });
});
