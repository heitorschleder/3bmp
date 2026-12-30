import { beforeEach, describe, expect, it } from "vitest";
import { Wallets } from "../../src/worker/casino/wallets";
import { memorySql } from "./sql";

const ALL = ["ana", "beto", "caio"];
// Meio-dia de 30/12/2026 em Brasília.
const DAY = Date.UTC(2026, 11, 30, 15);
const NICKS = new Map([["ana", "Ana"], ["beto", "Beto"], ["caio", "Caio"]]);

let sql: SqlStorage;
let wallets: Wallets;
beforeEach(() => {
  sql = memorySql();
  wallets = new Wallets(sql);
});

const fresh = (account: string) => ({ account, chips: 1000, debt: 0, loans: 0, best: 0, lastLoan: 0 });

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
  it("empresta 1.000 sem mudar os pontos", () => {
    expect(wallets.loan("ana", DAY)).toEqual({ account: "ana", chips: 2000, debt: 1000, loans: 1, best: 0, lastLoan: DAY });
    expect(wallets.ranking(["ana"]).rows[0]!.balance).toBe(0);
  });

  it("paga 1.000 da dívida", () => {
    wallets.loan("ana", DAY);
    wallets.loan("ana", DAY + 86_400_000);
    expect(wallets.repay("ana")).toEqual({ account: "ana", chips: 2000, debt: 1000, loans: 2, best: 0, lastLoan: DAY + 86_400_000 });
  });

  it("quita a dívida toda de uma vez, se tiver fichas", () => {
    wallets.loan("ana", DAY);
    wallets.loan("ana", DAY + 86_400_000);
    wallets.debit("ana", 1500);
    expect(() => wallets.repay("ana", true)).toThrow("Fichas insuficientes");
    wallets.credit("ana", 500);
    expect(wallets.repay("ana", true)).toMatchObject({ chips: 0, debt: 0 });
  });

  it("um empréstimo por dia, no horário de Brasília", () => {
    // 23h59 de um dia e meia-noite do seguinte em Brasília (UTC−3).
    const lastMinute = Date.UTC(2026, 11, 31, 2, 59);
    wallets.loan("ana", Date.UTC(2026, 11, 30, 3, 0));
    expect(() => wallets.loan("ana", lastMinute)).toThrow("Só um empréstimo por dia");
    expect(wallets.get("ana")).toMatchObject({ chips: 2000, debt: 1000, loans: 1 });
    expect(wallets.loan("ana", lastMinute + 60_000)).toMatchObject({ chips: 3000, debt: 2000, loans: 2 });
    // Outra pessoa não é afetada.
    expect(wallets.loan("beto", lastMinute + 60_000)).toMatchObject({ debt: 1000 });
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
    // Perdoar não libera outro empréstimo no mesmo dia.
    expect(() => wallets.loan("ana")).toThrow("Só um empréstimo por dia");
  });
});

describe("ranking", () => {
  it("ordena por saldo, inclui quem não tem carteira e não grava nada", () => {
    wallets.credit("beto", 500);
    wallets.loan("caio");
    wallets.debit("caio", 1500);
    const ranking = wallets.ranking(ALL);
    expect(ranking.season).toBe(1);
    expect(ranking.rows.map((r) => [r.account, r.balance])).toEqual([["beto", 500], ["ana", 0], ["caio", -1500]]);
    expect(ranking.rows[1]).toEqual({ ...fresh("ana"), balance: 0 });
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
      champion: { account: "ana", nick: "Ana", balance: 500 },
      paspalho: { account: "caio", nick: "Caio", balance: -1500 },
      // Com 3 contas, todas cabem nos 3 primeiros: os últimos não repetem ninguém.
      top: [
        { account: "ana", nick: "Ana", balance: 500 },
        { account: "beto", nick: "Beto", balance: 0 },
        { account: "caio", nick: "Caio", balance: -1500 },
      ],
      bottom: [],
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
    expect(wallets.newSeason(NICKS, ALL)).toMatchObject({ season: 1, champion: null, paspalho: null, top: [], bottom: [] });
    wallets.newSeason(NICKS, ALL);
    expect(wallets.hall().map((e) => e.season)).toEqual([2, 1]);
    expect(wallets.hall()[1]).toMatchObject({ champion: null, paspalho: null });
  });
});

describe("banco de antes", () => {
  it("acrescenta as colunas novas e mantém as carteiras", () => {
    const old = memorySql();
    old.exec(`CREATE TABLE casino_wallets (season INTEGER NOT NULL, account TEXT NOT NULL, chips INTEGER NOT NULL, debt INTEGER NOT NULL,
        loans INTEGER NOT NULL, best INTEGER NOT NULL, PRIMARY KEY (season, account));
      INSERT INTO casino_wallets VALUES (1, 'ana', 700, 1000, 1, 50);
      CREATE TABLE casino_hall (season INTEGER PRIMARY KEY, ended INTEGER NOT NULL, champion TEXT, champion_nick TEXT,
        champion_balance INTEGER, paspalho TEXT, paspalho_nick TEXT, paspalho_balance INTEGER);`);
    const w = new Wallets(old);
    expect(w.get("ana")).toEqual({ account: "ana", chips: 700, debt: 1000, loans: 1, best: 50, lastLoan: 0 });
    expect(w.loan("ana", DAY)).toMatchObject({ chips: 1700, lastLoan: DAY });
    new Wallets(old);
  });

  it("o hall antigo guardava fichas menos dívida: passa a pontos uma vez só", () => {
    const old = memorySql();
    old.exec(`CREATE TABLE casino_hall (season INTEGER PRIMARY KEY, ended INTEGER NOT NULL, champion TEXT, champion_nick TEXT,
        champion_balance INTEGER, paspalho TEXT, paspalho_nick TEXT, paspalho_balance INTEGER, top TEXT, bottom TEXT);
      INSERT INTO casino_hall VALUES (1, 0, 'ana', 'Ana', 1500, 'caio', 'Caio', 200, NULL, NULL);
      INSERT INTO casino_hall VALUES (2, 0, 'beto', 'Beto', 1950, 'duda', 'Duda', 1000,
        '[{"account":"beto","nick":"Beto","balance":1950}]', '[{"account":"duda","nick":"Duda","balance":1000}]');`);
    new Wallets(old);
    const hall = new Wallets(old).hall();
    expect(hall[1]).toMatchObject({ champion: { balance: 500 }, paspalho: { balance: -800 }, top: [{ balance: 500 }] });
    expect(hall[0]).toMatchObject({ champion: { balance: 950 }, top: [{ balance: 950 }], bottom: [{ balance: 0 }] });
  });
});

describe("os 3 primeiros e os 3 últimos", () => {
  it("guarda os 3 primeiros e os 3 últimos, do pior para cima, e lê o hall antigo", () => {
    const people = ["a", "b", "c", "d", "e", "f", "g"];
    people.forEach((p, i) => wallets.credit(p, (7 - i) * 10));
    const entry = wallets.newSeason(new Map(people.map((p) => [p, p.toUpperCase()])), people);
    expect(entry.top.map((e) => e.nick)).toEqual(["A", "B", "C"]);
    expect(entry.bottom.map((e) => e.nick)).toEqual(["G", "F", "E"]);
    expect(wallets.hall()[0]).toEqual(entry);
    // Temporada gravada antes das colunas novas: só o campeão e o PASPALHO.
    sql.exec(`UPDATE casino_hall SET top = NULL, bottom = NULL`);
    expect(wallets.hall()[0]).toMatchObject({ top: [{ nick: "A" }], bottom: [{ nick: "G" }] });
  });

  it("com 5 contas, os últimos são só quem não está entre os primeiros", () => {
    const people = ["a", "b", "c", "d", "e"];
    people.forEach((p, i) => wallets.credit(p, (5 - i) * 10));
    const entry = wallets.newSeason(new Map(people.map((p) => [p, p])), people);
    expect(entry.top.map((e) => e.account)).toEqual(["a", "b", "c"]);
    expect(entry.bottom.map((e) => e.account)).toEqual(["e", "d"]);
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
