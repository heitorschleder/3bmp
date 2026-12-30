import { JAIL_MIN_MS, PASSWORD_MAX, PASSWORD_MIN, USERNAME, cleanNick, type Account } from "../shared/protocol";

const ITERATIONS = 100_000; // o máximo que o Workers aceita no PBKDF2
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_MS = 90 * DAY;
/** Faltando menos que isso, a sessão é renovada por mais 90 dias. */
const RENEW_MS = 45 * DAY;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;
/** Letras e números sem os parecidos (0/o, 1/l/i), para ditar a senha nova sem erro. */
const READABLE = "abcdefghjkmnpqrstuvwxyz23456789";

interface Row extends Record<string, SqlStorageValue> {
  id: string; username: string; nick: string; avatar: string | null; silenced: number; jailed: number; jail_count: number; jailed_at: number;
}

const hex = (bytes: ArrayBuffer | Uint8Array) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function derive(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(salt), iterations: ITERATIONS }, key, 256);
  return hex(bits);
}

const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

/** Compara em tempo constante. */
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function checkPassword(password: unknown): asserts password is string {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) {
    throw new Error(`A senha precisa de pelo menos ${PASSWORD_MIN} caracteres.`);
  }
  if (password.length > PASSWORD_MAX) throw new Error("A senha é longa demais.");
}

const toAccount = (r: Row): Account => ({
  id: r.id, username: r.username, nick: r.nick, avatar: r.avatar, silenced: !!r.silenced,
  jailed: !!r.jailed, jailCount: r.jail_count, jailedUntil: r.jailed ? r.jailed_at + JAIL_MIN_MS : 0,
});
const COLUMNS = "id, username, nick, avatar, silenced, jailed, jail_count, jailed_at";

/** Contas e sessões, no SQLite da sala. As senhas ficam só como PBKDF2 com sal. */
export class Accounts {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, nick TEXT NOT NULL, avatar TEXT,
        salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL,
        silenced INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS sessions_account ON sessions (account);
    `);
    // Colunas que vieram depois: o SQLite não tem ADD COLUMN IF NOT EXISTS.
    const have = new Set(sql.exec<{ name: string }>(`SELECT name FROM pragma_table_info('accounts')`).toArray().map((c) => c.name));
    if (!have.has("jailed")) sql.exec(`ALTER TABLE accounts ADD COLUMN jailed INTEGER NOT NULL DEFAULT 0`);
    if (!have.has("jail_count")) sql.exec(`ALTER TABLE accounts ADD COLUMN jail_count INTEGER NOT NULL DEFAULT 0`);
    if (!have.has("jailed_at")) sql.exec(`ALTER TABLE accounts ADD COLUMN jailed_at INTEGER NOT NULL DEFAULT 0`);
    // O canal de voz em que a pessoa estava ao ser presa: é para onde ela volta.
    if (!have.has("jail_from")) sql.exec(`ALTER TABLE accounts ADD COLUMN jail_from TEXT`);
  }

  async register(username: unknown, password: unknown, nick: unknown): Promise<Account> {
    // O login é só minúsculo: maiúsculas são recusadas, não trocadas sem avisar. (Entrar aceita qualquer caixa.)
    const user = typeof username === "string" ? username.trim() : "";
    if (/[A-ZÀ-Þ]/.test(user)) throw new Error("Usuário: use só letras minúsculas.");
    if (!USERNAME.test(user)) {
      throw new Error("Usuário: use de 3 a 20 letras minúsculas, números, ponto, traço ou sublinhado.");
    }
    checkPassword(password);
    const clean = this.freeNick(nick);
    if (this.byUsername(user)) throw new Error("Esse usuário já existe. Escolha outro.");
    const salt = hex(random(16));
    const id = hex(random(6));
    this.sql.exec(`INSERT INTO accounts (id, username, nick, salt, hash, created) VALUES (?, ?, ?, ?, ?, ?)`,
      id, user, clean, salt, await derive(password, salt), Date.now());
    return this.get(id)!;
  }

  async login(username: unknown, password: unknown, now = Date.now()): Promise<Account> {
    const user = typeof username === "string" ? username.trim().toLowerCase() : "";
    const row = this.sql.exec<{ id: string; salt: string; hash: string; failed: number; locked_until: number }>(
      `SELECT id, salt, hash, failed, locked_until FROM accounts WHERE username = ?`, user).toArray()[0];
    if (row && row.locked_until > now) {
      const minutes = Math.ceil((row.locked_until - now) / 60_000);
      throw new Error(`Muitas tentativas. Tente de novo em ${minutes} ${minutes === 1 ? "minuto" : "minutos"}.`);
    }
    // Calcula o hash mesmo sem conta, para o tempo de resposta não revelar quem existe.
    const hash = await derive(typeof password === "string" ? password.slice(0, PASSWORD_MAX) : "", row?.salt ?? "-");
    if (!row || !same(hash, row.hash)) {
      if (row) {
        const failed = row.failed + 1;
        this.sql.exec(`UPDATE accounts SET failed = ?, locked_until = ? WHERE id = ?`,
          failed >= MAX_FAILS ? 0 : failed, failed >= MAX_FAILS ? now + LOCK_MS : 0, row.id);
      }
      throw new Error("Usuário ou senha incorretos.");
    }
    this.sql.exec(`UPDATE accounts SET failed = 0, locked_until = 0 WHERE id = ?`, row.id);
    return this.get(row.id)!;
  }

  async openSession(account: string, now = Date.now()) {
    const token = btoa(String.fromCharCode(...random(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    this.sql.exec(`DELETE FROM sessions WHERE expires <= ?`, now);
    this.sql.exec(`INSERT INTO sessions (hash, account, expires) VALUES (?, ?, ?)`, await sha256(token), account, now + SESSION_MS);
    return token;
  }

  /** A conta da sessão, ou null. Com `renew`, a sessão ganhou mais 90 dias e o cookie deve ser mandado de novo. */
  async session(token: string, now = Date.now()): Promise<{ account: Account; renew: boolean } | null> {
    if (!token || token.length > 100) return null;
    const key = await sha256(token);
    const row = this.sql.exec<{ account: string; expires: number }>(
      `SELECT account, expires FROM sessions WHERE hash = ?`, key).toArray()[0];
    if (!row || row.expires <= now) return null;
    const account = this.get(row.account);
    if (!account) return null;
    const renew = row.expires - now < RENEW_MS;
    if (renew) this.sql.exec(`UPDATE sessions SET expires = ? WHERE hash = ?`, now + SESSION_MS, key);
    return { account, renew };
  }

  async closeSession(token: string) {
    this.sql.exec(`DELETE FROM sessions WHERE hash = ?`, await sha256(token));
  }

  closeAll(account: string) {
    this.sql.exec(`DELETE FROM sessions WHERE account = ?`, account);
  }

  get(id: string): Account | null {
    const row = this.sql.exec<Row>(`SELECT ${COLUMNS} FROM accounts WHERE id = ?`, id).toArray()[0];
    return row ? toAccount(row) : null;
  }

  byUsername(username: string): Account | null {
    const row = this.sql.exec<Row>(`SELECT ${COLUMNS} FROM accounts WHERE username = ?`, username).toArray()[0];
    return row ? toAccount(row) : null;
  }

  all(): Account[] {
    return this.sql.exec<Row>(`SELECT ${COLUMNS} FROM accounts ORDER BY lower(nick)`).toArray().map(toAccount);
  }

  setNick(id: string, nick: unknown): Account {
    this.sql.exec(`UPDATE accounts SET nick = ? WHERE id = ?`, this.freeNick(nick, id), id);
    return this.get(id)!;
  }

  setAvatar(id: string, avatar: string | null) {
    this.sql.exec(`UPDATE accounts SET avatar = ? WHERE id = ?`, avatar, id);
  }

  setSilenced(id: string, on: boolean) {
    this.sql.exec(`UPDATE accounts SET silenced = ? WHERE id = ?`, on ? 1 : 0, id);
  }

  /** Prende (somando uma ida à prisão, se ainda não estava) ou solta. `from` é o canal de voz de onde saiu. */
  setJailed(id: string, on: boolean, from: string | null = null, now = Date.now()) {
    if (on) {
      this.sql.exec(`UPDATE accounts SET jailed = 1, jail_count = jail_count + 1, jailed_at = ?, jail_from = ? WHERE id = ? AND jailed = 0`,
        now, from, id);
    } else this.sql.exec(`UPDATE accounts SET jailed = 0, jail_from = NULL WHERE id = ?`, id);
  }

  /** Quem já cumpriu os JAIL_MIN_MS, com o canal de onde saiu (null se não estava em nenhum). */
  dueReleases(now = Date.now()): { id: string; from: string | null }[] {
    return this.sql.exec<{ id: string; from: string | null }>(
      `SELECT id, jail_from AS "from" FROM accounts WHERE jailed = 1 AND jailed_at + ? <= ?`, JAIL_MIN_MS, now).toArray();
  }

  /** Quando vence a próxima pena, ou null se ninguém está preso. */
  nextRelease(): number | null {
    const row = this.sql.exec<{ at: number | null }>(`SELECT min(jailed_at) + ? AS at FROM accounts WHERE jailed = 1`, JAIL_MIN_MS).one();
    return row.at ?? null;
  }

  async changePassword(id: string, current: unknown, next: unknown) {
    const row = this.sql.exec<{ salt: string; hash: string }>(`SELECT salt, hash FROM accounts WHERE id = ?`, id).toArray()[0];
    if (!row) throw new Error("Conta não encontrada.");
    const typed = typeof current === "string" ? current.slice(0, PASSWORD_MAX) : "";
    if (!same(await derive(typed, row.salt), row.hash)) throw new Error("A senha atual não confere.");
    checkPassword(next);
    await this.setPassword(id, next);
  }

  /** Gera uma senha nova (para ditar a quem esqueceu) e derruba as sessões da conta. */
  async resetPassword(id: string) {
    if (!this.get(id)) throw new Error("Conta não encontrada.");
    const password = [...random(12)].map((b) => READABLE[b % READABLE.length]).join("");
    await this.setPassword(id, password);
    this.closeAll(id);
    return password;
  }

  remove(id: string) {
    this.closeAll(id);
    this.sql.exec(`DELETE FROM accounts WHERE id = ?`, id);
  }

  private async setPassword(id: string, password: string) {
    const salt = hex(random(16));
    this.sql.exec(`UPDATE accounts SET salt = ?, hash = ?, failed = 0, locked_until = 0 WHERE id = ?`,
      salt, await derive(password, salt), id);
  }

  /** Apelido limpo e que nenhuma outra conta usa (sem diferenciar maiúsculas). */
  private freeNick(nick: unknown, self = "") {
    const clean = cleanNick(nick);
    if (!clean) throw new Error("Escolha um apelido.");
    if (this.sql.exec(`SELECT 1 FROM accounts WHERE lower(nick) = lower(?) AND id != ?`, clean, self).toArray().length) {
      throw new Error("Esse apelido já é de outra pessoa.");
    }
    return clean;
  }
}

/** Compara dois segredos (como o código de convite) sem que o tempo de resposta dê pistas. */
export async function sameSecret(a: string, b: string) {
  return same(await sha256(a), await sha256(b));
}
