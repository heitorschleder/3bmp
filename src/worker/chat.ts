import {
  CHAT_CHANNELS, CHAT_TEXT_MAX, FILE_MAX, isDm, isFileType,
  type ChatChannel, type ChatFile, type ChatMessage, type FileType, type Reaction,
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
/** Emojis diferentes numa mesma mensagem. */
const MAX_REACTIONS = 20;

interface Row extends Record<string, SqlStorageValue> {
  id: number; channel: string; author: string; nick: string; text: string;
  file: string | null; type: string | null; name: string | null; w: number | null; h: number | null; at: number;
  avatar: string | null; edited: number | null;
}

/** Histórico do chat e arquivos de uma sala, no SQLite do próprio Durable Object. */
export class Chat {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL, author TEXT NOT NULL, nick TEXT NOT NULL,
        text TEXT NOT NULL, file TEXT, w INTEGER, h INTEGER, name TEXT, at INTEGER NOT NULL, avatar TEXT, edited INTEGER);
      CREATE INDEX IF NOT EXISTS messages_channel ON messages (channel, id);
      CREATE TABLE IF NOT EXISTS files (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, size INTEGER NOT NULL, author TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS parts (
        file TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (file, n));
      CREATE TABLE IF NOT EXISTS reactions (
        message INTEGER NOT NULL, emoji TEXT NOT NULL, who TEXT NOT NULL,
        PRIMARY KEY (message, emoji, who));
    `);
  }

  /** As últimas mensagens de cada canal (e das conversas privadas de `me`), e quais canais têm mais para trás. */
  recent(me: string) {
    const messages: ChatMessage[] = [];
    const more: ChatChannel[] = [];
    const dms = this.sql.exec<{ channel: string }>(
      `SELECT DISTINCT channel FROM messages WHERE channel LIKE ? OR channel LIKE ?`, `dm:${me}:%`, `dm:%:${me}`,
    ).toArray().map((r) => r.channel).filter(isDm);
    for (const channel of [...CHAT_CHANNELS, ...dms]) {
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

  add(channel: ChatChannel, author: string, nick: string, avatar: string | null, text: string, file: Omit<ChatFile, "type"> | null) {
    const clean = text.replace(/\r\n?/g, "\n").trim().slice(0, CHAT_TEXT_MAX);
    if (file && !this.sql.exec(`SELECT 1 FROM files WHERE id = ? AND author = ?`, file.id, author).toArray().length) {
      throw new Error("O arquivo não foi encontrado. Envie de novo.");
    }
    if (!clean && !file) throw new Error("Mensagem vazia");
    const { id } = this.sql.exec<{ id: number }>(
      `INSERT INTO messages (channel, author, nick, avatar, text, file, w, h, name, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      channel, author, nick, avatar, clean, file?.id ?? null, file?.w ?? null, file?.h ?? null, file?.name ?? null, Date.now(),
    ).one();
    if (changed(this.sql.exec(`DELETE FROM messages WHERE channel = ? AND id <= ?`, channel, id - KEEP_MESSAGES))) this.sql.exec(`DELETE FROM reactions WHERE message NOT IN (SELECT id FROM messages)`);
    return this.select(`WHERE m.id = ?`, id)[0]!;
  }

  /**
   * Mensagens com todas essas palavras, sem ligar para acento nem maiúscula ("amanha" acha "Amanhã"), nos canais
   * abertos e nas conversas privadas de `me`, da mais nova para a mais antiga. O grupo é pequeno: percorre o texto aqui.
   */
  search(q: string, me: string, limit = 50) {
    const words = plain(q).split(/\s+/).filter(Boolean).slice(0, 5);
    if (!words.length) return [];
    const ids: number[] = [];
    const rows = this.sql.exec<{ id: number; text: string }>(
      `SELECT id, text FROM messages WHERE channel IN (${CHAT_CHANNELS.map(() => "?").join(",")}) OR channel LIKE ? OR channel LIKE ? ORDER BY id DESC`,
      ...CHAT_CHANNELS, `dm:${me}:%`, `dm:%:${me}`,
    );
    for (const { id, text } of rows) {
      const t = plain(text);
      if (words.every((w) => t.includes(w))) ids.push(id);
      if (ids.length >= limit) break;
    }
    if (!ids.length) return [];
    return this.select(`WHERE m.id IN (${ids.map(() => "?").join(",")}) ORDER BY m.id DESC`, ...ids)
      .filter((m) => !isDm(m.channel) || m.channel.split(":").includes(me));
  }

  /** Canal da mensagem, ou null se ela não existe mais. */
  channelOf(id: number): ChatChannel | null {
    return (this.sql.exec<{ channel: string }>(`SELECT channel FROM messages WHERE id = ?`, id).toArray()[0]?.channel as ChatChannel) ?? null;
  }

  /** Conta que escreveu a mensagem, ou null se ela não existe mais. */
  author(id: number) {
    return this.sql.exec<{ author: string }>(`SELECT author FROM messages WHERE id = ?`, id).toArray()[0]?.author ?? null;
  }

  /** Troca o texto da mensagem, se `allowed` aceitar o autor. */
  edit(id: number, text: unknown, allowed: (author: string) => boolean, now = Date.now()) {
    const row = this.sql.exec<{ author: string; file: string | null }>(`SELECT author, file FROM messages WHERE id = ?`, id).toArray()[0];
    if (!row) throw new Error("Essa mensagem foi apagada");
    if (!allowed(row.author)) throw new Error("Você não pode editar essa mensagem");
    const clean = typeof text === "string" ? text.replace(/\r\n?/g, "\n").trim().slice(0, CHAT_TEXT_MAX) : "";
    if (!clean && !row.file) throw new Error("A mensagem ficaria vazia. Para tirar, apague.");
    this.sql.exec(`UPDATE messages SET text = ?, edited = ? WHERE id = ?`, clean, now, id);
    return { text: clean, edited: now };
  }

  /** Apaga a mensagem (e o arquivo dela), se `allowed` aceitar o autor. Devolve se apagou. */
  remove(id: number, allowed: (author: string) => boolean) {
    const author = this.author(id);
    if (author === null || !allowed(author)) return false;
    const row = this.sql.exec<{ file: string | null }>(`DELETE FROM messages WHERE id = ? RETURNING file`, id).toArray()[0];
    if (!row) return false;
    if (row.file) this.dropFile(row.file);
    this.sql.exec(`DELETE FROM reactions WHERE message = ?`, id);
    return true;
  }

  /** Liga ou desliga a reação da conta. Devolve as reações da mensagem, ou null se ela não existe. */
  react(id: number, emoji: string, who: string): Reaction[] | null {
    if (!this.sql.exec(`SELECT 1 FROM messages WHERE id = ?`, id).toArray().length) return null;
    if (!changed(this.sql.exec(`DELETE FROM reactions WHERE message = ? AND emoji = ? AND who = ?`, id, emoji, who))) {
      const kinds = this.sql.exec<{ n: number }>(
        `SELECT COUNT(DISTINCT emoji) AS n FROM reactions WHERE message = ? AND emoji != ?`, id, emoji).one().n;
      if (kinds >= MAX_REACTIONS) throw new Error("Essa mensagem já tem reações demais");
      this.sql.exec(`INSERT INTO reactions (message, emoji, who) VALUES (?, ?, ?)`, id, emoji, who);
    }
    return this.reactions([id]).get(id) ?? [];
  }

  /** Reações de várias mensagens, na ordem em que cada emoji apareceu. */
  private reactions(ids: number[]) {
    const out = new Map<number, Reaction[]>();
    if (!ids.length) return out;
    const rows = this.sql.exec<{ message: number; emoji: string; who: string }>(
      `SELECT message, emoji, who FROM reactions WHERE message IN (${ids.map(() => "?").join(",")}) ORDER BY rowid`, ...ids);
    for (const { message, emoji, who } of rows) {
      const list = out.get(message) ?? [];
      const r = list.find((x) => x.emoji === emoji);
      if (r) r.by.push(who);
      else list.push({ emoji, by: [who] });
      out.set(message, list);
    }
    return out;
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
    const rows = this.sql.exec<Row>(
      `SELECT m.id, m.channel, m.author, m.nick, m.avatar, m.text, m.file, f.type, m.name, m.w, m.h, m.at, m.edited
       FROM messages m LEFT JOIN files f ON f.id = m.file ${where}`, ...args,
    ).toArray();
    const reactions = this.reactions(rows.map((r) => r.id));
    return rows.map((r): ChatMessage => ({
      id: r.id, channel: r.channel as ChatChannel, author: r.author, nick: r.nick, text: r.text, at: r.at,
      avatar: r.avatar, reactions: reactions.get(r.id) ?? [], edited: r.edited,
      // Arquivo apagado para abrir espaço: a mensagem fica, marcada como sem arquivo.
      file: r.file ? { id: r.type ? r.file : "", type: (r.type ?? "image/png") as FileType, name: r.name ?? "", w: r.w ?? 0, h: r.h ?? 0 } : null,
    }));
  }
}

/** Minúsculas e sem acento, para a busca. */
const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Se o comando mudou alguma linha. O cursor precisa ser lido até o fim para a contagem valer. */
function changed(cursor: SqlStorageCursor<Record<string, SqlStorageValue>>) {
  cursor.toArray();
  return cursor.rowsWritten > 0;
}
