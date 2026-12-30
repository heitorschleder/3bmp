import { describe, expect, it, vi } from "vitest";
import { Casino } from "../../src/worker/casino";
import { memorySql } from "./sql";

// Ordem de saída do sapato: Ana, Beto, carta aberta, Ana, Beto, carta virada.
// Ana fica com 20, Beto com 17 e o dealer para em 17: Ana ganha, Beto empata.
const ANA_WINS = "10♠,9♣,7♦,Q♥,8♥,10♣";

function setup(nicks: Record<string, string> = { ana: "Ana", beto: "Beto" }) {
  const sql = memorySql();
  const people = Object.entries(nicks).map(([id, nick]) => ({ id, nick }));
  const open = () => new Casino(sql, ANA_WINS, () => people, { dealerMs: 0 });
  const ids = () => people.map((p) => p.id);
  return { sql, people, open, ids, casino: open() };
}

// Ana e Beto sentam e apostam 100: a mesa distribui na hora.
function deal(casino: Casino, now = 0) {
  casino.handle("casinoSit", "ana", { seat: 0 }, now);
  casino.handle("casinoSit", "beto", { seat: 1 }, now);
  casino.handle("casinoBet", "ana", { main: 100, pairs: 0, three: 0 }, now);
  return casino.handle("casinoBet", "beto", { main: 100, pairs: 0, three: 0 }, now);
}

const chips = (casino: Casino, ids: string[], account: string) =>
  casino.ranking(ids).rows.find((r) => r.account === account)!.chips;

describe("Casino", () => {
  it("joga uma rodada com dois jogadores e continua depois de recarregar", () => {
    const { casino, open, ids } = setup();
    deal(casino);
    expect(casino.view().phase).toBe("playing");
    expect(chips(casino, ids(), "ana")).toBe(900);
    casino.handle("casinoAct", "ana", { action: "stand" }, 1000);

    // A memória da sala sumiu: a mesa volta do SQLite na vez do Beto.
    const again = open();
    expect(again.view().turn).toEqual({ seat: 1, hand: 0 });
    const { announce } = again.handle("casinoAct", "beto", { action: "stand" }, 2000);
    expect(again.view().phase).toBe("settled");
    expect(chips(again, ids(), "ana")).toBe(1100);
    expect(chips(again, ids(), "beto")).toBe(1000);
    expect(announce).toEqual([
      "👑 Ana é o mais rico do 3BMP (1.100 fichas)",
      "🤡 Beto é o novo PASPALHO (1.000)",
    ]);
  });

  it("anuncia o título só quando o dono muda", () => {
    const { casino } = setup();
    deal(casino);
    casino.handle("casinoAct", "ana", { action: "stand" }, 1000);
    expect(casino.handle("casinoAct", "beto", { action: "stand" }, 2000).announce).toHaveLength(2);

    // O sapato viciado volta igual: Ana ganha de novo e continua a mais rica.
    casino.handle("casinoBet", "ana", { main: 100, pairs: 0, three: 0 }, 3000);
    casino.handle("casinoBet", "beto", { main: 100, pairs: 0, three: 0 }, 3000);
    casino.handle("casinoAct", "ana", { action: "stand" }, 4000);
    expect(casino.handle("casinoAct", "beto", { action: "stand" }, 5000).announce).toEqual([]);
  });

  it("a temporada pedida no meio da rodada vale depois do pagamento", () => {
    const { casino, ids } = setup();
    deal(casino);
    expect(casino.requestSeason("ana").announce).toEqual([]);
    expect(() => casino.requestSeason("ana")).toThrow("A nova temporada já foi pedida");
    expect(casino.hall()).toEqual([]);
    expect(casino.ranking(ids()).season).toBe(1);

    casino.handle("casinoAct", "ana", { action: "stand" }, 1000);
    const { announce } = casino.handle("casinoAct", "beto", { action: "stand" }, 2000);
    expect(announce.at(-1)).toBe(
      "🏁 Nova temporada do Cassino! Campeão: Ana (1.100). PASPALHO: Beto (1.000). Todo mundo volta a 1.000.");
    expect(casino.hall()).toMatchObject([{
      season: 1, champion: { account: "ana", nick: "Ana", balance: 1100 }, paspalho: { account: "beto", balance: 1000 },
    }]);
    const ranking = casino.ranking(ids());
    expect(ranking.season).toBe(2);
    expect(ranking.rows.map((r) => r.balance)).toEqual([1000, 1000]);
    expect(ranking.richest).toBeNull();
  });

  it("com a mesa parada a temporada vira na hora, sem campeão", () => {
    const { casino, ids } = setup();
    expect(casino.requestSeason("ana").announce).toEqual(["🏁 Nova temporada do Cassino! Todo mundo volta a 1.000."]);
    expect(casino.ranking(ids()).season).toBe(2);
  });

  it("perdoar a dívida anuncia e confere os títulos", () => {
    const { casino } = setup({ ana: "Ana", beto: "Beto", caio: "Caio" });
    expect(casino.handle("casinoLoan", "caio", {}, 0).announce).toEqual([]);
    expect(() => casino.handle("casinoForgive", "ana", { account: "beto" }, 0)).toThrow("Essa pessoa não deve nada");
    expect(casino.handle("casinoForgive", "ana", { account: "caio" }, 0).announce).toEqual([
      "🙏 Ana perdoou a dívida de Caio (1.000)",
      "👑 Caio é o mais rico do 3BMP (2.000 fichas)",
    ]);
    expect(() => casino.handle("casinoForgive", "ana", { account: "zeca" }, 0)).toThrow("Essa conta não existe mais");
    // Quem gerencia o Cassino não perdoa a própria dívida.
    casino.handle("casinoLoan", "ana", {}, 0);
    expect(() => casino.handle("casinoForgive", "ana", { account: "ana" }, 0)).toThrow("Você não pode perdoar a própria dívida");
  });

  it("remover a conta libera a cadeira no meio da vez", () => {
    const { casino, people, sql } = setup();
    deal(casino);
    expect(casino.view().turn).toEqual({ seat: 0, hand: 0 });
    people.splice(0, 1);
    casino.remove("ana", 500);
    // O prazo virou zero: o próximo tick passa a vez para o Beto.
    expect(casino.wake()).toBeLessThanOrEqual(1000);
    casino.tick(1000);
    expect(casino.view().turn).toEqual({ seat: 1, hand: 0 });
    casino.handle("casinoAct", "beto", { action: "stand" }, 2000);
    expect(casino.view().seats[0]).toBeNull();
    // O prêmio da Ana não recria a carteira de uma conta apagada.
    expect(sql.exec(`SELECT * FROM casino_wallets WHERE account = 'ana'`).toArray()).toEqual([]);
  });

  it("o anúncio de um tick que pagou a rodada sobrevive ao pedido recusado", () => {
    const { casino } = setup();
    deal(casino);
    casino.handle("casinoAct", "ana", { action: "stand" }, 1000);
    // O prazo do Beto acabou: o tick paga a rodada e só então a jogada da Ana é recusada.
    expect(() => casino.handle("casinoAct", "ana", { action: "hit" }, 50_000)).toThrow("Não é a sua vez");
    expect(casino.view().phase).toBe("settled");
    expect(casino.drain()).toEqual([
      "👑 Ana é o mais rico do 3BMP (1.100 fichas)",
      "🤡 Beto é o novo PASPALHO (1.000)",
    ]);
    expect(casino.drain()).toEqual([]);
  });

  it("remover a conta devolve os anúncios do tick", () => {
    const { casino, people } = setup({ ana: "Ana", beto: "Beto", caio: "Caio" });
    deal(casino);
    casino.handle("casinoAct", "ana", { action: "stand" }, 1000);
    people.splice(2, 1);
    expect(casino.remove("caio", 50_000).announce).toEqual([
      "👑 Ana é o mais rico do 3BMP (1.100 fichas)",
      "🤡 Beto é o novo PASPALHO (1.000)",
    ]);
  });

  it("uma mesa gravada com defeito não derruba a sala: começa uma nova", () => {
    const { sql, open } = setup();
    sql.exec(`CREATE TABLE IF NOT EXISTS casino_state (id INTEGER PRIMARY KEY, json TEXT NOT NULL)`);
    sql.exec(`INSERT INTO casino_state (id, json) VALUES (1, ?)`, "{quebrado");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const casino = open();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    expect(casino.view().phase).toBe("idle");
    deal(casino);
    expect(casino.view().phase).toBe("playing");
  });

  it("erro do SQLite ao ler a mesa sobe, sem trocar a rodada gravada por uma mesa vazia", () => {
    const base = memorySql();
    const sql = { exec: (query: string, ...args: unknown[]) => {
      if (query.startsWith("SELECT json FROM casino_state")) throw new Error("SQLite ocupado");
      return base.exec(query, ...args);
    } } as unknown as SqlStorage;
    expect(() => new Casino(sql, ANA_WINS, () => [])).toThrow("SQLite ocupado");
  });

  it("carteiras e mesa gravam juntas: se a mesa não grava, o pagamento também não", () => {
    const base = memorySql();
    let broken = false;
    // A gravação da mesa falha uma vez, depois de a rodada já ter pago a Ana.
    const sql = { exec: (query: string, ...args: unknown[]) => {
      if (broken && query.includes("INTO casino_state") && String(args[0]).includes(`"phase":"settled"`)) {
        broken = false;
        throw new Error("disco cheio");
      }
      return base.exec(query, ...args);
    } } as unknown as SqlStorage;
    const transaction = <T>(fn: () => T): T => {
      base.exec("BEGIN");
      try {
        const out = fn();
        base.exec("COMMIT");
        return out;
      } catch (e) {
        base.exec("ROLLBACK");
        throw e;
      }
    };
    const people = [{ id: "ana", nick: "Ana" }, { id: "beto", nick: "Beto" }];
    const casino = new Casino(sql, ANA_WINS, () => people, { dealerMs: 0 }, transaction);
    const ids = ["ana", "beto"];
    deal(casino);
    casino.handle("casinoAct", "ana", { action: "stand" }, 1000);
    broken = true;
    expect(() => casino.handle("casinoAct", "beto", { action: "stand" }, 2000)).toThrow("disco cheio");
    // Nada do pagamento ficou: nem as fichas, nem a mesa, nem os anúncios.
    expect(chips(casino, ids, "ana")).toBe(900);
    expect(casino.view().turn).toEqual({ seat: 1, hand: 0 });
    expect(casino.drain()).toEqual([]);
    expect(casino.handle("casinoAct", "beto", { action: "stand" }, 3000).announce).toEqual([
      "👑 Ana é o mais rico do 3BMP (1.100 fichas)",
      "🤡 Beto é o novo PASPALHO (1.000)",
    ]);
    expect(chips(casino, ids, "ana")).toBe(1100);
  });

  it("um pedido recusado não muda a mesa", () => {
    const { casino, ids } = setup();
    deal(casino);
    expect(() => casino.handle("casinoAct", "beto", { action: "stand" }, 1000)).toThrow("Não é a sua vez");
    expect(() => casino.handle("casinoSit", "ana", { seat: 3 }, 1000)).toThrow("Você já está sentado");
    expect(casino.view().turn).toEqual({ seat: 0, hand: 0 });
    expect(chips(casino, ids(), "ana")).toBe(900);
  });

  it("all-in aposta todas as fichas, arredondadas nos 5, e ignora o que veio no pedido", () => {
    const { casino, ids } = setup({ ana: "Ana" });
    casino.handle("casinoLoan", "ana", {}, 0);
    casino.handle("casinoSit", "ana", { seat: 0 }, 0);
    casino.handle("casinoBet", "ana", { main: 10, pairs: 50, three: 50, allIn: true }, 0);
    expect(casino.view().seats[0]!.bet).toEqual({ main: 2000, pairs: 0, three: 0 });
    // As 2.000 fichas (1.000 do começo e 1.000 emprestadas) estão na mesa.
    expect(chips(casino, ids(), "ana")).toBe(0);
  });
});
