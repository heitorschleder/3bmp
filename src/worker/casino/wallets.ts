// Carteiras do Cassino: fichas, dívida, ranking, títulos e temporadas, no SQLite da sala.
import { CASINO } from "../../shared/blackjack";
import type { HallEntry, Ranking, Wallet } from "../../shared/protocol";

type Kind = "richest" | "paspalho";
type Titles = Record<Kind, string | null>;

interface WalletRow extends Record<string, SqlStorageValue> {
  account: string; chips: number; debt: number; loans: number; best: number; lastLoan: number;
}

interface HallRow extends Record<string, SqlStorageValue> {
  season: number; ended: number;
  champion: string | null; champion_nick: string | null; champion_balance: number | null;
  paspalho: string | null; paspalho_nick: string | null; paspalho_balance: number | null;
  top: string | null; bottom: string | null;
}

const COLUMNS = "account, chips, debt, loans, best, last_loan AS lastLoan";

const newWallet = (account: string): Wallet => ({ account, chips: CASINO.start, debt: 0, loans: 0, best: 0, lastLoan: 0 });

/** O dia no horário de Brasília (UTC−3, sem horário de verão desde 2019): o empréstimo é um por dia. */
export const loanDay = (ms: number) => Math.floor((ms - 3 * 3_600_000) / 86_400_000);

/** Acrescenta a coluna se a tabela foi criada antes dela existir. */
function addColumn(sql: SqlStorage, table: string, column: string, type: string) {
  const has = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray().some((c) => c.name === column);
  if (!has) sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

function checkAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("Valor inválido");
}

const winner = (account: string | null, nick: string | null, balance: number | null) =>
  account === null ? null : { account, nick: nick!, balance: balance! };

/**
 * Cada débito ou crédito é uma única instrução SQL, e as fichas nunca ficam negativas.
 * As carteiras são por temporada: zerar é abrir a próxima, sem apagar nada.
 */
export class Wallets {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS casino_wallets (
        season INTEGER NOT NULL, account TEXT NOT NULL, chips INTEGER NOT NULL, debt INTEGER NOT NULL,
        loans INTEGER NOT NULL, best INTEGER NOT NULL, PRIMARY KEY (season, account));
      CREATE TABLE IF NOT EXISTS casino_titles (kind TEXT PRIMARY KEY, account TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS casino_hall (
        season INTEGER PRIMARY KEY, ended INTEGER NOT NULL,
        champion TEXT, champion_nick TEXT, champion_balance INTEGER,
        paspalho TEXT, paspalho_nick TEXT, paspalho_balance INTEGER);
      CREATE TABLE IF NOT EXISTS casino_meta (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
    `);
    addColumn(sql, "casino_wallets", "last_loan", "INTEGER NOT NULL DEFAULT 0");
    // Os 3 primeiros e os 3 últimos de cada temporada, em JSON.
    addColumn(sql, "casino_hall", "top", "TEXT");
    addColumn(sql, "casino_hall", "bottom", "TEXT");
    this.toPoints();
  }

  /**
   * Os pontos contam só o que foi ganho: fichas menos dívida menos as 1.000 do começo.
   * O hall gravado antes disso guardava fichas menos dívida: desconta as 1.000 uma vez só.
   */
  private toPoints() {
    if (this.sql.exec(`SELECT 1 FROM casino_meta WHERE key = 'points'`).toArray().length) return;
    const shift = (list: string | null) => list === null ? null
      : JSON.stringify((JSON.parse(list) as { balance: number }[]).map((p) => ({ ...p, balance: p.balance - CASINO.start })));
    for (const row of this.sql.exec<HallRow>(`SELECT * FROM casino_hall`).toArray()) {
      this.sql.exec(`UPDATE casino_hall SET champion_balance = champion_balance - ?, paspalho_balance = paspalho_balance - ?,
          top = ?, bottom = ? WHERE season = ?`, CASINO.start, CASINO.start, shift(row.top), shift(row.bottom), row.season);
    }
    this.sql.exec(`INSERT INTO casino_meta (key, value) VALUES ('points', 1)`);
  }

  season(): number {
    const row = this.sql.exec<{ value: number }>(`SELECT value FROM casino_meta WHERE key = 'season'`).toArray()[0];
    return row?.value ?? 1;
  }

  /** A carteira da temporada atual, criada com as fichas iniciais se ainda não existir. */
  get(account: string): Wallet {
    const season = this.season();
    const fresh = newWallet(account);
    this.sql.exec(`INSERT OR IGNORE INTO casino_wallets (season, account, chips, debt, loans, best) VALUES (?, ?, ?, ?, ?, ?)`,
      season, account, fresh.chips, fresh.debt, fresh.loans, fresh.best);
    return this.sql.exec<WalletRow>(`SELECT ${COLUMNS} FROM casino_wallets WHERE season = ? AND account = ?`, season, account).one();
  }

  debit(account: string, amount: number): void {
    checkAmount(amount);
    this.get(account);
    const done = this.sql.exec(`UPDATE casino_wallets SET chips = chips - ? WHERE season = ? AND account = ? AND chips >= ?`,
      amount, this.season(), account, amount);
    if (done.rowsWritten === 0) throw new Error("Fichas insuficientes. Peça um empréstimo.");
  }

  /** `win` é o prêmio líquido da mão, para o recorde em `best`. */
  credit(account: string, amount: number, win?: number): void {
    checkAmount(amount);
    if (win !== undefined && !(Number.isSafeInteger(win) && win >= 0)) throw new Error("Valor inválido");
    this.get(account);
    this.sql.exec(`UPDATE casino_wallets SET chips = chips + ?, best = max(best, ?) WHERE season = ? AND account = ?`,
      amount, win ?? 0, this.season(), account);
  }

  /** Um empréstimo por dia (horário de Brasília). */
  loan(account: string, now = Date.now()): Wallet {
    const { lastLoan } = this.get(account);
    if (lastLoan && loanDay(lastLoan) === loanDay(now)) throw new Error("Só um empréstimo por dia. Amanhã tem mais.");
    this.sql.exec(`UPDATE casino_wallets SET chips = chips + ?, debt = debt + ?, loans = loans + 1, last_loan = ? WHERE season = ? AND account = ?`,
      CASINO.loan, CASINO.loan, now, this.season(), account);
    return this.get(account);
  }

  /** Paga 1.000 da dívida, ou ela toda com `all`. */
  repay(account: string, all = false): Wallet {
    const { debt } = this.get(account);
    if (debt <= 0) throw new Error("Você não deve nada");
    const amount = all ? debt : Math.min(debt, CASINO.loan);
    const done = this.sql.exec(`UPDATE casino_wallets SET chips = chips - ?, debt = debt - ? WHERE season = ? AND account = ? AND chips >= ?`,
      amount, amount, this.season(), account, amount);
    if (done.rowsWritten === 0) throw new Error("Fichas insuficientes");
    return this.get(account);
  }

  /** Zera a dívida e devolve quanto era. */
  forgive(account: string): number {
    const { debt } = this.get(account);
    this.sql.exec(`UPDATE casino_wallets SET debt = 0 WHERE season = ? AND account = ?`, this.season(), account);
    return debt;
  }

  /** Só lê: os títulos são os gravados pela última chamada de `titles`. */
  ranking(accounts: string[]): Ranking {
    return { season: this.season(), rows: this.rows(accounts), ...this.holders() };
  }

  /** Confere quem é o mais rico e o PASPALHO, grava e diz quais títulos mudaram de dono. */
  titles(accounts: string[]): Titles & { changed: Kind[] } {
    const rows = this.rows(accounts);
    const before = this.holders();
    // O título é de quem está sozinho no extremo. Num empate, só continua com quem já o tinha.
    // Com todos iguais (ou uma conta só) não há extremo: ninguém tem título.
    const level = rows[0]?.balance === rows.at(-1)?.balance;
    const holder = (extreme: number | undefined, current: string | null) => {
      const tied = rows.filter((r) => r.balance === extreme).map((r) => r.account);
      if (level) return null;
      if (tied.length === 1) return tied[0]!;
      return current !== null && tied.includes(current) ? current : null;
    };
    const after: Titles = {
      richest: holder(rows[0]?.balance, before.richest),
      paspalho: holder(rows.at(-1)?.balance, before.paspalho),
    };
    const changed = (["richest", "paspalho"] as const).filter((kind) => after[kind] !== before[kind]);
    for (const kind of changed) {
      const account = after[kind];
      if (account === null) this.sql.exec(`DELETE FROM casino_titles WHERE kind = ?`, kind);
      else this.sql.exec(`INSERT OR REPLACE INTO casino_titles (kind, account) VALUES (?, ?)`, kind, account);
    }
    return { ...after, changed };
  }

  /** Guarda o campeão e o PASPALHO no hall e abre a próxima temporada, sem títulos. */
  newSeason(nicks: Map<string, string>, accounts: string[]): HallEntry {
    const { richest, paspalho } = this.titles(accounts);
    const rows = this.rows(accounts);
    const entryOf = (account: string | null) => account === null ? null : {
      account, nick: nicks.get(account) ?? account, balance: rows.find((r) => r.account === account)!.balance,
    };
    // Os 3 primeiros e os 3 últimos (do pior para cima), sem repetir ninguém. Todos empatados: ninguém se destaca.
    const level = rows[0]?.balance === rows.at(-1)?.balance;
    const top = level ? [] : rows.slice(0, 3).map((r) => entryOf(r.account)!);
    const bottom = level ? [] : rows.slice(3).slice(-3).reverse().map((r) => entryOf(r.account)!);
    const entry: HallEntry = {
      season: this.season(), ended: Date.now(), champion: entryOf(richest), paspalho: entryOf(paspalho), top, bottom,
    };
    this.sql.exec(`INSERT INTO casino_hall (season, ended, champion, champion_nick, champion_balance,
        paspalho, paspalho_nick, paspalho_balance, top, bottom) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.season, entry.ended,
      entry.champion?.account ?? null, entry.champion?.nick ?? null, entry.champion?.balance ?? null,
      entry.paspalho?.account ?? null, entry.paspalho?.nick ?? null, entry.paspalho?.balance ?? null,
      JSON.stringify(top), JSON.stringify(bottom));
    this.sql.exec(`INSERT OR REPLACE INTO casino_meta (key, value) VALUES ('season', ?)`, entry.season + 1);
    this.sql.exec(`DELETE FROM casino_titles`);
    return entry;
  }

  /** Da temporada mais nova para a mais antiga. */
  hall(): HallEntry[] {
    return this.sql.exec<HallRow>(`SELECT * FROM casino_hall ORDER BY season DESC`).toArray().map((r) => {
      const champion = winner(r.champion, r.champion_nick, r.champion_balance);
      const paspalho = winner(r.paspalho, r.paspalho_nick, r.paspalho_balance);
      // Temporadas de antes da lista: só o campeão e o PASPALHO.
      return {
        season: r.season,
        ended: r.ended,
        champion,
        paspalho,
        top: r.top ? JSON.parse(r.top) : champion ? [champion] : [],
        bottom: r.bottom ? JSON.parse(r.bottom) : paspalho ? [paspalho] : [],
      };
    });
  }

  /** Conta apagada: saem as carteiras e os títulos. O hall é história e fica. */
  remove(account: string): void {
    this.sql.exec(`DELETE FROM casino_wallets WHERE account = ?`, account);
    this.sql.exec(`DELETE FROM casino_titles WHERE account = ?`, account);
  }

  /** As contas pedidas, da mais rica à mais pobre. Quem não tem carteira entra com as fichas iniciais, sem gravar. */
  private rows(accounts: string[]): Ranking["rows"] {
    const stored = new Map(this.sql.exec<WalletRow>(`SELECT ${COLUMNS} FROM casino_wallets WHERE season = ?`, this.season())
      .toArray().map((w) => [w.account, w]));
    return accounts
      .map((account) => stored.get(account) ?? newWallet(account))
      // Pontos: só o que foi ganho, sem as fichas do começo e sem o que foi emprestado.
      .map((w) => ({ ...w, balance: w.chips - w.debt - CASINO.start }))
      .sort((a, b) => b.balance - a.balance);
  }

  private holders(): Titles {
    const titles: Titles = { richest: null, paspalho: null };
    for (const row of this.sql.exec<{ kind: Kind; account: string }>(`SELECT kind, account FROM casino_titles`).toArray()) {
      titles[row.kind] = row.account;
    }
    return titles;
  }
}
