import {
  AVATAR_MAX, AVATAR_TYPES, BANNER_COOLDOWN_MS, BANNER_SHOW_MS, BANNER_TEXT_MAX, TAG_COLOR, TAG_NAME_MAX, TAGS_MAX, nickKey,
  type Banner, type Tag,
} from "../shared/protocol";

/** Fotos de perfil, tags e o banner da sala, no SQLite do Durable Object. */
export class People {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS avatars (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tags (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tagged (who TEXT NOT NULL, tag INTEGER NOT NULL, PRIMARY KEY (who, tag));
      CREATE TABLE IF NOT EXISTS banner (
        id INTEGER PRIMARY KEY AUTOINCREMENT, nick TEXT NOT NULL, avatar TEXT, text TEXT NOT NULL, until INTEGER);
      CREATE TABLE IF NOT EXISTS banner_next (who TEXT PRIMARY KEY, at INTEGER NOT NULL);
    `);
  }

  /** Guarda a foto pelo hash do conteúdo: a mesma foto enviada de novo não ocupa mais espaço. */
  async storeAvatar(type: string, data: ArrayBuffer) {
    if (!AVATAR_TYPES.includes(type as never) || !data.byteLength || data.byteLength > AVATAR_MAX) {
      throw new Error("A foto precisa ser PNG, JPEG, GIF ou WebP de até 256 KB.");
    }
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
    const id = [...digest.slice(0, 12)].map((b) => b.toString(16).padStart(2, "0")).join("");
    this.sql.exec(`INSERT INTO avatars (id, type, data, at) VALUES (?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET at = excluded.at`, id, type, data, Date.now());
    return id;
  }

  avatar(id: string) {
    return this.sql.exec<{ type: string; data: ArrayBuffer }>(`SELECT type, data FROM avatars WHERE id = ?`, id).toArray()[0] ?? null;
  }

  hasAvatar(id: string) {
    return this.sql.exec(`SELECT 1 FROM avatars WHERE id = ?`, id).toArray().length > 0;
  }

  tags() {
    const tags = this.sql.exec<{ id: number; name: string; color: string }>(`SELECT id, name, color FROM tags ORDER BY id`)
      .toArray().map((t): Tag => ({ ...t }));
    const assigned: Record<string, number[]> = {};
    for (const { who, tag } of this.sql.exec<{ who: string; tag: number }>(`SELECT who, tag FROM tagged ORDER BY rowid`)) {
      (assigned[who] ??= []).push(tag);
    }
    return { tags, assigned };
  }

  createTag(name: unknown, color: unknown) {
    const clean = typeof name === "string" ? [...name.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim()].slice(0, TAG_NAME_MAX).join("") : "";
    if (!clean || typeof color !== "string" || !TAG_COLOR.test(color)) throw new Error("A tag precisa de um nome e uma cor");
    if (this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tags`).one().n >= TAGS_MAX) {
      throw new Error(`A sala já tem ${TAGS_MAX} tags. Apague alguma para criar outra.`);
    }
    if (this.sql.exec(`SELECT 1 FROM tags WHERE lower(name) = lower(?)`, clean).toArray().length) {
      throw new Error("Já existe uma tag com esse nome");
    }
    return this.sql.exec<{ id: number }>(`INSERT INTO tags (name, color) VALUES (?, ?) RETURNING id`, clean, color).one().id;
  }

  deleteTag(id: number) {
    this.sql.exec(`DELETE FROM tagged WHERE tag = ?`, id);
    this.sql.exec(`DELETE FROM tags WHERE id = ?`, id);
  }

  setTag(nick: string, tag: number, on: boolean) {
    if (!this.sql.exec(`SELECT 1 FROM tags WHERE id = ?`, tag).toArray().length) throw new Error("Essa tag foi apagada");
    if (on) this.sql.exec(`INSERT OR IGNORE INTO tagged (who, tag) VALUES (?, ?)`, nickKey(nick), tag);
    else this.sql.exec(`DELETE FROM tagged WHERE who = ? AND tag = ?`, nickKey(nick), tag);
  }

  /**
   * Põe o aviso na fila. A espera de 10 minutos é por nickname, para sair e
   * voltar à sala não furar a fila.
   */
  post(nick: string, avatar: string | null, text: unknown, now = Date.now()) {
    const clean = typeof text === "string" ? [...text.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim()].slice(0, BANNER_TEXT_MAX).join("") : "";
    if (!clean) throw new Error("Escreva o aviso");
    const who = nickKey(nick);
    const next = this.sql.exec<{ at: number }>(`SELECT at FROM banner_next WHERE who = ?`, who).toArray()[0]?.at ?? 0;
    if (next > now) {
      const minutes = Math.ceil((next - now) / 60_000);
      throw new Error(`Você pode mandar outro aviso em ${minutes} ${minutes === 1 ? "minuto" : "minutos"}.`);
    }
    this.sql.exec(`INSERT INTO banner (nick, avatar, text) VALUES (?, ?, ?)`, nick, avatar, clean);
    this.sql.exec(`INSERT OR REPLACE INTO banner_next (who, at) VALUES (?, ?)`, who, now + BANNER_COOLDOWN_MS);
    this.sql.exec(`DELETE FROM banner_next WHERE at < ?`, now);
    return now + BANNER_COOLDOWN_MS;
  }

  /**
   * Tira o aviso que acabou e põe o próximo da fila no ar. Devolve o banner e
   * quando ele muda de novo (para o alarme da sala).
   */
  advance(now = Date.now()): { banner: Banner; wake: number | null } {
    this.sql.exec(`DELETE FROM banner WHERE until IS NOT NULL AND until <= ?`, now);
    let current = this.sql.exec<{ id: number; nick: string; avatar: string | null; text: string; until: number | null }>(
      `SELECT id, nick, avatar, text, until FROM banner ORDER BY id LIMIT 1`).toArray()[0];
    if (current && current.until === null) {
      current.until = now + BANNER_SHOW_MS;
      this.sql.exec(`UPDATE banner SET until = ? WHERE id = ?`, current.until, current.id);
    }
    const queued = this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM banner`).one().n;
    return {
      banner: { current: current ? { ...current, until: current.until! } : null, queued: Math.max(0, queued - 1) },
      wake: current?.until ?? null,
    };
  }
}
