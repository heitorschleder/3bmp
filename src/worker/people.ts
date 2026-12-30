import {
  AVATAR_MAX, AVATAR_TYPES, BANNER_COOLDOWN_MS, BANNER_SHOW_MS, BANNER_TEXT_MAX, TAG_COLOR, TAG_NAME_MAX, TAGS_MAX,
  type Banner, type Tag,
} from "../shared/protocol";
import { ALL_POWERS, POWERS, actorOf, may, type Actor } from "../shared/powers";

const ADMIN_COLOR = "#e11d48";

/** Fotos de perfil, tags (e cargos) e o banner da sala, no SQLite do Durable Object. */
export class People {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS avatars (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, color TEXT NOT NULL,
        perms INTEGER NOT NULL DEFAULT 0, fixed INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS tagged (who TEXT NOT NULL, tag INTEGER NOT NULL, PRIMARY KEY (who, tag));
      CREATE TABLE IF NOT EXISTS banner (
        id INTEGER PRIMARY KEY AUTOINCREMENT, who TEXT NOT NULL, nick TEXT NOT NULL, avatar TEXT, text TEXT NOT NULL,
        until INTEGER, priority INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS banner_next (who TEXT PRIMARY KEY, at INTEGER NOT NULL);
    `);
    // A tag Admin existe desde o começo e é sempre a primeira.
    if (!sql.exec(`SELECT 1 FROM tags WHERE fixed = 1`).toArray().length) {
      sql.exec(`INSERT INTO tags (name, color, perms, fixed) VALUES ('Admin', ?, ?, 1)`, ADMIN_COLOR, ALL_POWERS);
    }
    // Bancos antigos guardam o Admin com os poderes de antes: ele sempre tem todos.
    sql.exec(`UPDATE tags SET perms = ? WHERE fixed = 1`, ALL_POWERS);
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
    const tags = this.sql.exec<{ id: number; name: string; color: string; perms: number; fixed: number }>(
      `SELECT id, name, color, perms, fixed FROM tags ORDER BY id`).toArray().map((t): Tag => ({ ...t, fixed: !!t.fixed }));
    const assigned: Record<string, number[]> = {};
    for (const { who, tag } of this.sql.exec<{ who: string; tag: number }>(`SELECT who, tag FROM tagged ORDER BY rowid`)) {
      (assigned[who] ??= []).push(tag);
    }
    return { tags, assigned };
  }

  /** O que a conta pode fazer, pelas tags que tem. */
  actor(account: string): Actor {
    const { tags, assigned } = this.tags();
    return actorOf(tags, assigned, account);
  }

  isAdmin(account: string) {
    return this.actor(account).admin;
  }

  createTag(actor: Actor, name: unknown, color: unknown, perms: unknown) {
    const clean = cleanTagName(name);
    const bits = cleanPerms(perms);
    if (!clean || typeof color !== "string" || !TAG_COLOR.test(color)) throw new Error("A tag precisa de um nome e uma cor");
    if (bits) this.mayGrant(actor, bits);
    if (this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tags`).one().n >= TAGS_MAX) {
      throw new Error(`A sala já tem ${TAGS_MAX} tags. Apague alguma para criar outra.`);
    }
    this.uniqueName(clean);
    return this.sql.exec<{ id: number }>(
      `INSERT INTO tags (name, color, perms) VALUES (?, ?, ?) RETURNING id`, clean, color, bits).one().id;
  }

  updateTag(actor: Actor, id: number, name: unknown, color: unknown, perms: unknown) {
    const tag = this.tag(id);
    const clean = cleanTagName(name);
    if (!clean || typeof color !== "string" || !TAG_COLOR.test(color)) throw new Error("A tag precisa de um nome e uma cor");
    let bits = cleanPerms(perms);
    if (tag.fixed) {
      if (!actor.admin) throw new Error("Só quem é Admin mexe na tag Admin");
      bits = ALL_POWERS;
    } else {
      if (tag.perms) this.mayGrant(actor, tag.perms);
      if (bits) this.mayGrant(actor, bits);
    }
    this.uniqueName(clean, id);
    this.sql.exec(`UPDATE tags SET name = ?, color = ?, perms = ? WHERE id = ?`, clean, color, bits, id);
  }

  deleteTag(actor: Actor, id: number) {
    const tag = this.tag(id);
    if (tag.fixed) throw new Error("A tag Admin não pode ser apagada");
    if (tag.perms) this.mayGrant(actor, tag.perms);
    this.sql.exec(`DELETE FROM tagged WHERE tag = ?`, id);
    this.sql.exec(`DELETE FROM tags WHERE id = ?`, id);
  }

  /** Põe ou tira a tag de `target`. Cargos seguem as regras de quem pode dar o quê. */
  setTag(actor: Actor, actorId: string, target: string, id: number, on: boolean) {
    const tag = this.tag(id);
    if (tag.fixed) {
      if (!actor.admin) throw new Error("Só quem é Admin dá ou tira a tag Admin");
      if (!on && this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tagged WHERE tag = ?`, id).one().n <= 1
        && this.has(target, id)) {
        throw new Error("Precisa sobrar pelo menos um Admin");
      }
    } else if (tag.perms) {
      this.mayGrant(actor, tag.perms);
      if (!actor.admin && target === actorId) throw new Error("Você não pode mexer nos seus próprios cargos");
      if (!actor.admin && this.isAdmin(target)) throw new Error("Só quem é Admin mexe nos cargos de um Admin");
    }
    if (on) this.sql.exec(`INSERT OR IGNORE INTO tagged (who, tag) VALUES (?, ?)`, target, id);
    else this.sql.exec(`DELETE FROM tagged WHERE who = ? AND tag = ?`, target, id);
  }

  makeAdmin(account: string) {
    const { id } = this.sql.exec<{ id: number }>(`SELECT id FROM tags WHERE fixed = 1`).one();
    this.sql.exec(`INSERT OR IGNORE INTO tagged (who, tag) VALUES (?, ?)`, account, id);
  }

  /** Se a conta é o único Admin (e não pode ser removida). */
  lastAdmin(account: string) {
    const { id } = this.sql.exec<{ id: number }>(`SELECT id FROM tags WHERE fixed = 1`).one();
    return this.has(account, id) && this.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM tagged WHERE tag = ?`, id).one().n <= 1;
  }

  /** Conta removida: some das tags, da fila de avisos e da espera. */
  forget(account: string) {
    this.sql.exec(`DELETE FROM tagged WHERE who = ?`, account);
    this.sql.exec(`DELETE FROM banner WHERE who = ? AND until IS NULL`, account);
    this.sql.exec(`DELETE FROM banner_next WHERE who = ?`, account);
  }

  private tag(id: number) {
    const row = this.sql.exec<{ perms: number; fixed: number }>(`SELECT perms, fixed FROM tags WHERE id = ?`, id).toArray()[0];
    if (!row) throw new Error("Essa tag foi apagada");
    return { perms: row.perms, fixed: !!row.fixed };
  }

  private has(account: string, tag: number) {
    return this.sql.exec(`SELECT 1 FROM tagged WHERE who = ? AND tag = ?`, account, tag).toArray().length > 0;
  }

  /** Só quem gerencia cargos mexe em tags com poderes, e só com poderes que tem. */
  private mayGrant(actor: Actor, bits: number) {
    if (!may(actor, POWERS.ROLES)) throw new Error("Você não pode mexer em cargos");
    if (!actor.admin && (bits & ~actor.perms) !== 0) throw new Error("Você só pode dar poderes que você tem");
  }

  private uniqueName(name: string, self = -1) {
    if (this.sql.exec(`SELECT 1 FROM tags WHERE lower(name) = lower(?) AND id != ?`, name, self).toArray().length) {
      throw new Error("Já existe uma tag com esse nome");
    }
  }

  /**
   * Põe o aviso na fila. A espera de 10 minutos é por conta. Com o poder de
   * avisos, não espera e entra logo depois do aviso que está no ar.
   */
  post(account: string, nick: string, avatar: string | null, text: unknown, skip: boolean, now = Date.now()) {
    const clean = typeof text === "string" ? [...text.replace(/\p{C}/gu, " ").replace(/\s+/g, " ").trim()].slice(0, BANNER_TEXT_MAX).join("") : "";
    if (!clean) throw new Error("Escreva o aviso");
    if (skip) {
      this.sql.exec(`INSERT INTO banner (who, nick, avatar, text, priority) VALUES (?, ?, ?, ?, 1)`, account, nick, avatar, clean);
      return now;
    }
    const next = this.sql.exec<{ at: number }>(`SELECT at FROM banner_next WHERE who = ?`, account).toArray()[0]?.at ?? 0;
    if (next > now) {
      const minutes = Math.ceil((next - now) / 60_000);
      throw new Error(`Você pode mandar outro aviso em ${minutes} ${minutes === 1 ? "minuto" : "minutos"}.`);
    }
    this.sql.exec(`INSERT INTO banner (who, nick, avatar, text) VALUES (?, ?, ?, ?)`, account, nick, avatar, clean);
    this.sql.exec(`INSERT OR REPLACE INTO banner_next (who, at) VALUES (?, ?)`, account, now + BANNER_COOLDOWN_MS);
    this.sql.exec(`DELETE FROM banner_next WHERE at < ?`, now);
    return now + BANNER_COOLDOWN_MS;
  }

  /** Aviso do próprio 3BMP (o Cassino): entra na fila normal, sem a espera de ninguém. */
  postSystem(text: string) {
    this.sql.exec(`INSERT INTO banner (who, nick, avatar, text) VALUES ('3bmp', '3BMP', NULL, ?)`, text);
  }

  /** Derruba o aviso que está no ar; o próximo entra em `advance`. */
  drop() {
    this.sql.exec(`DELETE FROM banner WHERE until IS NOT NULL`);
  }

  /**
   * Tira o aviso que acabou e põe o próximo da fila no ar. Devolve o banner e
   * quando ele muda de novo (para o alarme da sala).
   */
  advance(now = Date.now()): { banner: Banner; wake: number | null } {
    this.sql.exec(`DELETE FROM banner WHERE until IS NOT NULL AND until <= ?`, now);
    let current = this.sql.exec<{ id: number; nick: string; avatar: string | null; text: string; until: number | null }>(
      `SELECT id, nick, avatar, text, until FROM banner ORDER BY until IS NULL, priority DESC, id LIMIT 1`).toArray()[0];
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

const cleanTagName = (name: unknown) =>
  typeof name === "string" ? [...name.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim()].slice(0, TAG_NAME_MAX).join("") : "";

const cleanPerms = (perms: unknown) => (Number.isInteger(perms) ? (perms as number) & ALL_POWERS : 0);
