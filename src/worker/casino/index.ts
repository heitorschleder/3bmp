// O Cassino da sala: junta a mesa, as carteiras, a gravação no SQLite e os anúncios dos títulos.
import { CASINO } from "../../shared/blackjack";
import type { Account, Action, HallEntry, Ranking, Requests, TableView } from "../../shared/protocol";
import { newShoe, riggedShoe, type Shoe } from "./shoe";
import { type Bank, Table } from "./table";
import { Wallets } from "./wallets";

/** Os pedidos da mesa e da banca que passam por `handle`. */
export type CasinoOp =
  | "casinoSit" | "casinoStand" | "casinoBet" | "casinoInsurance" | "casinoAct"
  | "casinoLoan" | "casinoRepay" | "casinoForgive";

type Person = Pick<Account, "id" | "nick">;

// Números como no Brasil (1.100), com o sinal de menos de verdade (−3.000).
const fmt = (n: number) => n.toLocaleString("pt-BR").replace("-", "−");
// Pontos com sinal: +350, 0, −50.
const pts = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));

/**
 * Toda mudança grava a mesa em `casino_state` antes de responder: a sala hiberna e
 * pode acordar sem memória no meio da rodada. Os anúncios voltam para a sala postar no banner.
 */
export class Casino {
  private table: Table;
  private wallets: Wallets;
  private shoe: () => Shoe;
  private bank: Bank;
  /** Anúncios ainda não entregues (um pedido pode falhar depois de o tick já ter pago a rodada). */
  private out: string[] = [];

  /**
   * `shoe` é o sapato viciado e `timing` os prazos encurtados dos testes (CASINO_SHOE e CASINO_TURN_MS);
   * `people` são as contas da sala. `transaction` roda cada passo de uma vez só no SQLite
   * (o `transactionSync` do Durable Object): carteiras e mesa gravam juntas ou nada grava.
   */
  constructor(
    private sql: SqlStorage, shoe: string | undefined, private people: () => Person[],
    private timing: { turnMs?: number; dealerMs?: number } = {},
    private transaction: <T>(fn: () => T) => T = (fn) => fn(),
  ) {
    this.shoe = () => (shoe ? riggedShoe(shoe) : newShoe());
    this.wallets = new Wallets(sql);
    sql.exec(`CREATE TABLE IF NOT EXISTS casino_state (id INTEGER PRIMARY KEY, json TEXT NOT NULL)`);
    this.table = this.load();
    // Conta apagada no meio da rodada: o prêmio dela não recria a carteira.
    this.bank = {
      debit: (account, n) => this.wallets.debit(account, n),
      credit: (account, n, win) => {
        if (this.people().some((p) => p.id === account)) this.wallets.credit(account, n, win);
      },
    };
  }

  view(): TableView {
    return this.table.view();
  }

  ranking(accounts: string[]): Ranking {
    return this.wallets.ranking(accounts);
  }

  hall(): HallEntry[] {
    return this.wallets.hall();
  }

  handle<K extends CasinoOp>(op: K, account: string, args: Requests[K]["in"], now: number): { announce: string[] } {
    const a = args as Record<string, unknown>;
    switch (op) {
      case "casinoSit": return this.change(now, () => this.table.sit(account, a.seat as number, now));
      case "casinoStand": return this.change(now, () => this.table.stand(account));
      case "casinoBet":
        return this.change(now, () => {
          // All-in: todas as fichas na principal.
          if (a.allIn === true) {
            const all = this.wallets.get(account).chips;
            return this.table.bet(this.bank, account, all, 0, 0, now, true);
          }
          return this.table.bet(this.bank, account, a.main as number, a.pairs as number, a.three as number, now);
        });
      case "casinoInsurance": return this.change(now, () => this.table.insurance(this.bank, account, a.take === true, now));
      case "casinoAct": return this.change(now, () => this.table.act(this.bank, account, a.action as Action, now));
      case "casinoLoan": return this.titlesChanged(() => this.wallets.loan(account, now));
      case "casinoRepay": return this.titlesChanged(() => this.wallets.repay(account, a.all === true));
      case "casinoForgive": return this.titlesChanged(() => this.forgive(account, a.account));
    }
    throw new Error("Operação desconhecida");
  }

  /** Quando a mesa precisa do próximo `tick` (0 ou passado: agora mesmo). */
  wake(): number | null {
    return this.table.wake();
  }

  tick(now: number): { announce: string[] } {
    return this.change(now, () => {});
  }

  /** Levanta da mesa (prisão), sem reclamar de quem nem estava sentado. */
  stand(account: string, now: number): { announce: string[] } {
    return this.change(now, () => this.standQuietly(account));
  }

  /** Nova temporada: na hora com a mesa parada, senão no pagamento da rodada em andamento. */
  requestSeason(_by: string): { announce: string[] } {
    if (this.pendingSeason()) throw new Error("A nova temporada já foi pedida");
    const { phase } = this.table.view();
    if (phase === "idle" || phase === "settled") {
      this.atomically(() => this.newSeason());
      return this.flush();
    }
    this.sql.exec(`INSERT OR REPLACE INTO casino_meta (key, value) VALUES ('pending_season', 1)`);
    return this.flush();
  }

  /** Conta apagada: sai da mesa (a vez dela acaba) e as carteiras somem. */
  remove(account: string, now = Date.now()): { announce: string[] } {
    const { announce } = this.change(now, () => this.standQuietly(account));
    this.transaction(() => this.wallets.remove(account));
    return { announce: [...announce, ...this.drain()] };
  }

  /** Anúncios que ficaram para trás quando um pedido falhou depois de o tick já ter pago a rodada. */
  drain(): string[] {
    return this.flush().announce;
  }

  private standQuietly(account: string) {
    if (this.table.view().seats.some((seat) => seat?.account === account)) this.table.stand(account);
  }

  /** Tick e depois a mudança, cada um gravado. Se algo falhar, a mesa volta ao que estava gravado. */
  private change(now: number, apply: () => void): { announce: string[] } {
    this.step(() => this.table.tick(this.bank, now));
    this.step(apply);
    return this.flush();
  }

  private step(apply: () => void) {
    this.atomically(() => {
      apply();
      if (this.table.settledRound() !== null) {
        this.titles();
        if (this.pendingSeason()) this.newSeason();
      }
      this.sql.exec(`INSERT OR REPLACE INTO casino_state (id, json) VALUES (1, ?)`, this.table.toJSON());
    });
  }

  /** Numa transação: se algo falhar, nada grava, a mesa volta ao que estava gravado e os anúncios do passo somem. */
  private atomically(apply: () => void) {
    const told = this.out.length;
    try {
      this.transaction(apply);
    } catch (e) {
      this.table = this.load();
      this.out.length = told;
      throw e;
    }
  }

  /**
   * Mesa gravada com defeito não derruba a sala: loga e começa uma mesa vazia. Erro do próprio
   * SQLite sobe: trocar a mesa por uma vazia aí gravaria por cima da rodada (e das apostas) que está salva.
   */
  private load(): Table {
    const row = this.sql.exec<{ json: string }>(`SELECT json FROM casino_state WHERE id = 1`).toArray()[0];
    if (!row) return new Table(this.shoe, this.timing.turnMs, this.timing.dealerMs);
    try {
      const table = Table.fromJSON(row.json, this.shoe, this.timing.turnMs, this.timing.dealerMs);
      table.view();
      return table;
    } catch (e) {
      console.error("Mesa do Cassino gravada com defeito; começando uma nova", e);
      return new Table(this.shoe, this.timing.turnMs, this.timing.dealerMs);
    }
  }

  private forgive(by: string, account: unknown) {
    if (account === by) throw new Error("Você não pode perdoar a própria dívida");
    const target = this.people().find((p) => p.id === account);
    if (!target) throw new Error("Essa conta não existe mais");
    const debt = this.wallets.forgive(target.id);
    if (!debt) throw new Error("Essa pessoa não deve nada");
    this.out.push(`🙏 ${this.nick(by)} perdoou a dívida de ${target.nick} (${fmt(debt)})`);
  }

  /** Mudança só nas carteiras: grava junto com a conferência dos títulos. */
  private titlesChanged(apply: () => void): { announce: string[] } {
    this.atomically(() => {
      apply();
      this.titles();
    });
    return this.flush();
  }

  /** Confere os títulos e anuncia quem passou a ter um. Título que ficou sem dono não é anunciado. */
  private titles() {
    const people = this.people();
    const result = this.wallets.titles(people.map((p) => p.id));
    const balances = new Map(this.wallets.ranking(people.map((p) => p.id)).rows.map((r) => [r.account, r.balance]));
    for (const kind of result.changed) {
      const account = result[kind];
      if (account === null) continue;
      const points = pts(balances.get(account)!);
      this.out.push(kind === "richest"
        ? `👑 ${this.nick(account)} é o mais rico do 3BMP (${points} pontos)`
        : `🤡 ${this.nick(account)} é o novo PASPALHO (${points} pontos)`);
    }
  }

  private newSeason() {
    const people = this.people();
    const entry = this.wallets.newSeason(new Map(people.map((p) => [p.id, p.nick])), people.map((p) => p.id));
    this.sql.exec(`DELETE FROM casino_meta WHERE key = 'pending_season'`);
    const parts = ["🏁 Nova temporada do Cassino!"];
    if (entry.champion) parts.push(`Campeão: ${entry.champion.nick} (${pts(entry.champion.balance)}).`);
    if (entry.paspalho) parts.push(`PASPALHO: ${entry.paspalho.nick} (${pts(entry.paspalho.balance)}).`);
    parts.push(`Todo mundo volta a ${fmt(CASINO.start)}.`);
    this.out.push(parts.join(" "));
    this.titles();
  }

  private pendingSeason(): boolean {
    return this.sql.exec(`SELECT 1 FROM casino_meta WHERE key = 'pending_season'`).toArray().length > 0;
  }

  private nick(account: string) {
    return this.people().find((p) => p.id === account)?.nick ?? account;
  }

  private flush(): { announce: string[] } {
    const announce = this.out;
    this.out = [];
    return { announce };
  }
}
