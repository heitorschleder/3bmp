import {
  CHAT_CHANNELS, CHAT_TEXT_MAX, FILE_MAX, isFileType,
  type ChatChannel, type ChatFile, type ChatMessage, type FileType,
} from "../shared/protocol";

/** Mensagens que a sala mostra de cada canal ao entrar. */
export const RECENT = 50;
/** Mensagens guardadas por canal; as mais antigas vão saindo. */
const KEEP_MESSAGES = 2000;
/** Espaço máximo dos arquivos de uma sala; ao passar, os mais antigos são apagados. */
const KEEP_BYTES = 300 * 1024 * 1024;
/** Arquivos com mais tempo que isso são apagados (a mensagem fica, sem o arquivo). */
const KEEP_FILE_MS = 60 * 24 * 60 * 60 * 1000;
/** O SQLite do Durable Object aceita até 2 MB por valor; o arquivo vai em pedaços. */
const PART = 1024 * 1024;

interface Row extends Record<string, SqlStorageValue> {
  id: number; channel: string; author: string; nick: string; text: string;
  file: string | null; type: string | null; name: string | null; w: number | null; h: number | null; at: number;
}

/** Histórico do chat e arquivos de uma sala, no SQLite do próprio Durable Object. */
export class Chat {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, author TEXT NOT NULL, nick TEXT NOT NULL,
        text TEXT NOT NULL, file TEXT, w INTEGER, h INTEGER, name TEXT, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_channel ON messages (channel, id);
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS parts (
        file TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (file, n));
    `);
  }

  /** As últimas mensagens de cada canal, e quais canais têm mais para trás. */
  recent() {
    const messages: ChatMessage[] = [];
    const more: ChatChannel[] = [];
    for (const channel of CHAT_CHANNELS) {
      const { messages: page, more: older } = this.page(channel, Number.MAX_SAFE_INTEGER);
      messages.push(...page);
      if (older) more.push(channel);
    }
    return { messages, more };
  }

  page(channel: ChatChannel, before: number) {
    const rows = this.select(`WHERE m.channel = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?`, channel, before, RECENT + 1);
    return { messages: rows.slice(0, RECENT).reverse(), more: rows.length > RECENT };
  }

  add(channel: ChatChannel, author: string, nick: string, text: string, file: Omit<ChatFile, "type"> | null) {
    const clean = text.replace(/\r\n?/g, "\n").trim().slice(0, CHAT_TEXT_MAX);
    if (file && !this.sql.exec(`SELECT 1 FROM files WHERE id = ? AND author = ?`, file.id, author).toArray().length) {
      throw new Error("O arquivo não foi encontrado. Envie de novo.");
    }
    if (!clean && !file) throw new Error("Mensagem vazia");
    const { id } = this.sql.exec<{ id: number }>(
      `INSERT INTO messages (channel, author, nick, text, file, w, h, name, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      channel, author, nick, clean, file?.id ?? null, file?.w ?? null, file?.h ?? null, file?.name ?? null, Date.now(),
    ).one();
    this.sql.exec(`DELETE FROM messages WHERE channel = ? AND id <= ?`, channel, id - KEEP_MESSAGES);
    return this.select(`WHERE m.id = ?`, id)[0]!;
  }

  /** Apaga a mensagem (e o arquivo dela) se for de quem pediu. Devolve se apagou. */
  remove(id: number, author: string) {
    const row = this.sql.exec<{ file: string | null }>(
      `DELETE FROM messages WHERE id = ? AND author = ? RETURNING file`, id, author).toArray()[0];
    if (!row) return false;
    if (row.file) this.dropFile(row.file);
    return true;
  }

  /** Guarda um arquivo enviado e abre espaço apagando os mais antigos. */
  store(type: FileType, data: ArrayBuffer, author: string) {
    if (!isFileType(type) || data.byteLength === 0 || data.byteLength > FILE_MAX) throw new Error("Arquivo inválido");
    const id = [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");
    this.prune(data.byteLength);
    this.sql.exec(`INSERT INTO files (id, type, size, author, at) VALUES (?, ?, ?, ?, ?)`,
      id, type, data.byteLength, author, Date.now());
    for (let n = 0; n * PART < data.byteLength; n++) {
      this.sql.exec(`INSERT INTO parts (file, n, data) VALUES (?, ?, ?)`, id, n, data.slice(n * PART, (n + 1) * PART));
    }
    return id;
  }

  file(id: string) {
    const meta = this.sql.exec<{ type: string; size: number }>(`SELECT type, size FROM files WHERE id = ?`, id).toArray()[0];
    if (!meta) return null;
    const body = new Uint8Array(meta.size);
    let offset = 0;
    for (const { data } of this.sql.exec<{ data: ArrayBuffer }>(`SELECT data FROM parts WHERE file = ? ORDER BY n`, id)) {
      body.set(new Uint8Array(data), offset);
      offset += data.byteLength;
    }
    return { type: meta.type, body };
  }

  private prune(incoming: number) {
    for (const { id } of this.sql.exec<{ id: string }>(`SELECT id FROM files WHERE at < ?`, Date.now() - KEEP_FILE_MS).toArray()) {
      this.dropFile(id);
    }
    let used = this.sql.exec<{ total: number }>(`SELECT COALESCE(SUM(size), 0) AS total FROM files`).one().total;
    if (used + incoming <= KEEP_BYTES) return;
    for (const { id, size } of this.sql.exec<{ id: string; size: number }>(`SELECT id, size FROM files ORDER BY at`).toArray()) {
      this.dropFile(id);
      used -= size;
      if (used + incoming <= KEEP_BYTES) return;
    }
  }

  private dropFile(id: string) {
    this.sql.exec(`DELETE FROM parts WHERE file = ?`, id);
    this.sql.exec(`DELETE FROM files WHERE id = ?`, id);
  }

  private select(where: string, ...args: SqlStorageValue[]) {
    return this.sql.exec<Row>(
      `SELECT m.id, m.channel, m.author, m.nick, m.text, m.file, f.type, m.name, m.w, m.h, m.at
       FROM messages m LEFT JOIN files f ON f.id = m.file ${where}`, ...args,
    ).toArray().map((r): ChatMessage => ({
      id: r.id, channel: r.channel as ChatChannel, author: r.author, nick: r.nick, text: r.text, at: r.at,
      // Arquivo apagado para abrir espaço: a mensagem fica, marcada como sem arquivo.
      file: r.file ? { id: r.type ? r.file : "", type: (r.type ?? "image/png") as FileType, name: r.name ?? "", w: r.w ?? 0, h: r.h ?? 0 } : null,
    }));
  }
}
