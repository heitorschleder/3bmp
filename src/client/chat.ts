import { batch, computed, signal } from "@preact/signals";
import {
  CHAT_CHANNELS, FILE_MAX, isChatChannel, isDm, isFileType, type DmChannel,
  type ChatChannel, type ChatMessage, type FileType, type ServerMessage,
} from "../shared/protocol";
import { findMentions } from "../shared/mentions";
import type { Request } from "./socket";

/** Arquivo pronto para ir junto com a mensagem. */
export interface Attachment {
  blob: Blob;
  type: FileType;
  name: string;
  w: number;
  h: number;
  /** Endereço local para a prévia; liberar com `URL.revokeObjectURL`. */
  preview: string;
}

function loadClosed(): Partial<Record<DmChannel, number>> {
  try {
    const saved = JSON.parse(localStorage.getItem("dmClosed") ?? "{}");
    return Object.fromEntries(Object.entries(saved).filter(([c, id]) => isDm(c) && typeof id === "number")) as Partial<Record<DmChannel, number>>;
  } catch {
    return {};
  }
}

/** Lado maior de uma foto depois de reduzida. */
const MAX_SIDE = 2560;
/** Fotos maiores que isso são recomprimidas mesmo sem passar do tamanho. */
const RECOMPRESS_OVER = 1.5 * 1024 * 1024;

/** Por canal. As conversas privadas entram quando aparecem, então qualquer canal pode faltar. */
type ByChannel<T> = Partial<Record<ChatChannel, T>>;
const empty = <T,>(make: () => T) => Object.fromEntries(CHAT_CHANNELS.map((c) => [c, make()])) as ByChannel<T>;
const channels = <T,>(by: ByChannel<T>) => Object.keys(by) as ChatChannel[];

/** O chat da sala: mensagens de cada canal, o que falta ler e o envio de arquivos. */
export class ChatClient {
  readonly messages = signal<ByChannel<ChatMessage[]>>(empty(() => []));
  /** Canais com mensagens mais antigas no servidor. */
  readonly more = signal<ReadonlySet<ChatChannel>>(new Set());
  /** Canal aberto no painel, ou nenhum. */
  readonly open = signal<ChatChannel | null>(null);
  /** Última mensagem lida de cada canal (fica salva no navegador). */
  readonly read = signal<ByChannel<number>>(empty(() => 0));
  readonly unread = computed(() => {
    const me = this.deps.me();
    const read = this.read.value;
    const all = this.messages.value;
    return Object.fromEntries(channels(all).map((c) => [
      c, (all[c] ?? []).filter((m) => m.id > (read[c] ?? 0) && m.author !== me).length,
    ])) as ByChannel<number>;
  });
  /** Conversa privada aberta agora sem nenhuma mensagem ainda, para aparecer na lista. */
  private readonly started = signal<DmChannel | null>(null);
  /** Conversas privadas fechadas, com a última mensagem que havia ao fechar: mensagem nova reabre. Fica no navegador. */
  readonly closed = signal<Partial<Record<DmChannel, number>>>(loadClosed());
  /** Mensagem a destacar e mostrar no painel (vinda da busca). */
  readonly focus = signal<number | null>(null);
  /** Conversas privadas, a mais recente primeiro. */
  readonly dms = computed(() => {
    const all = this.messages.value;
    const closed = this.closed.value;
    const open = this.open.value;
    const list = channels(all).filter(isDm)
      .filter((c) => all[c]?.length && (c === open || (all[c]!.at(-1)!.id > (closed[c] ?? 0))));
    const started = this.started.value;
    if (started && !list.includes(started)) list.push(started);
    const last = (c: DmChannel) => all[c]?.at(-1)?.id ?? Number.MAX_SAFE_INTEGER;
    return list.sort((a, b) => last(b) - last(a));
  });
  /** Mensagens não lidas que chamam a pessoa: privadas de outra pessoa e marcações. Vira a bolinha da bandeja no app. */
  readonly attention = computed(() => {
    const me = this.deps.me();
    const read = this.read.value;
    const all = this.messages.value;
    let n = 0;
    for (const c of channels(all)) {
      for (const m of all[c] ?? []) {
        if (m.id > (read[c] ?? 0) && m.author !== me && (isDm(c) || this.mentionsMe(m))) n++;
      }
    }
    return n;
  });
  readonly totalUnread = computed(() => Object.values(this.unread.value).reduce((a: number, b) => a + (b ?? 0), 0));

  private readKey: string;

  constructor(private deps: {
    request: Request; me(): string;
    /** Contas do grupo, para achar as marcações. */
    accounts(): readonly { id: string; username: string }[];
    /** Chegou agora uma mensagem que marca você. */
    onMention?(message: ChatMessage): void;
  }) {
    this.readKey = "chatRead";
    try {
      this.read.value = { ...this.read.value, ...JSON.parse(localStorage.getItem(this.readKey) ?? "{}") };
    } catch {
      // Valor salvo estragado: começa do zero.
    }
    const last = localStorage.getItem("chatOpen");
    if (last && matchMedia("(min-width: 80rem)").matches && isChatChannel(last) && !isDm(last)) {
      this.open.value = last;
    }
  }

  receive(msg: Extract<ServerMessage, { t: "chat" | "unchat" | "react" | "edit" }>) {
    if (msg.t === "react" || msg.t === "edit") {
      const change = msg.t === "react"
        ? (m: ChatMessage) => ({ ...m, reactions: msg.reactions })
        : (m: ChatMessage) => ({ ...m, text: msg.text, edited: msg.edited });
      const next = { ...this.messages.value };
      for (const c of channels(next)) {
        if (next[c]!.some((m) => m.id === msg.id)) next[c] = next[c]!.map((m) => (m.id === msg.id ? change(m) : m));
      }
      this.messages.value = next;
      return;
    }
    if (msg.t === "unchat") {
      const next = { ...this.messages.value };
      for (const c of channels(next)) next[c] = next[c]!.filter((m) => m.id !== msg.id);
      this.messages.value = next;
      return;
    }
    batch(() => {
      const next = msg.replace ? empty<ChatMessage[]>(() => []) : { ...this.messages.value };
      const fresh: ChatMessage[] = [];
      for (const m of msg.messages) {
        if (!isChatChannel(m.channel)) continue;
        const list = next[m.channel] ?? [];
        if (list.some((x) => x.id === m.id)) continue;
        next[m.channel] = [...list, m];
        fresh.push(m);
      }
      this.messages.value = next;
      if (msg.more) this.more.value = new Set(msg.more);
      // Quem está com o canal aberto e a página à vista já leu.
      const open = this.open.value;
      if (open && !document.hidden) this.markRead(open);
      // A carga inicial (replace) é histórico: só mensagem nova chama a pessoa.
      // Mensagem privada de outra pessoa também chama, como uma marcação.
      if (!msg.replace) {
        for (const m of fresh) if (this.mentionsMe(m) || (isDm(m.channel) && m.author !== this.deps.me())) this.deps.onMention?.(m);
      }
    });
  }

  /** A mensagem marca você (e não foi você que escreveu). */
  mentionsMe(m: ChatMessage) {
    const me = this.deps.me();
    return m.author !== me && findMentions(m.text, this.deps.accounts()).some((x) => x.account === me);
  }

  show(channel: ChatChannel | null) {
    this.open.value = channel;
    if (channel && isDm(channel)) {
      this.started.value = channel;
      if (this.closed.value[channel] !== undefined) {
        const { [channel]: _, ...rest } = this.closed.value;
        this.saveClosed(rest);
      }
    }
    if (channel) {
      localStorage.setItem("chatOpen", channel);
      if (!isDm(channel)) localStorage.setItem("chatLast", channel);
      this.markRead(channel);
    } else {
      localStorage.removeItem("chatOpen");
    }
  }

  /** Tira a conversa privada da lista, sem apagar nada; volta com mensagem nova, pela busca ou pelo cartão da pessoa. */
  close(channel: DmChannel) {
    this.saveClosed({ ...this.closed.value, [channel]: this.messages.value[channel]?.at(-1)?.id ?? 0 });
    if (this.started.value === channel) this.started.value = null;
    if (this.open.value === channel) this.show(null);
    this.markRead(channel);
  }

  private saveClosed(next: Partial<Record<DmChannel, number>>) {
    this.closed.value = next;
    localStorage.setItem("dmClosed", JSON.stringify(next));
  }

  search(q: string) {
    return this.deps.request("search", { q });
  }

  /** Abre o canal da mensagem, carrega o histórico até ela (se for antiga) e a destaca. */
  async reveal(m: ChatMessage) {
    this.show(m.channel);
    for (let i = 0; i < 40 && !this.messages.value[m.channel]?.some((x) => x.id === m.id) && this.more.value.has(m.channel); i++) {
      await this.older(m.channel);
    }
    this.focus.value = m.id;
  }

  markRead(channel: ChatChannel) {
    const last = this.messages.value[channel]?.at(-1)?.id ?? 0;
    if (last <= (this.read.value[channel] ?? 0)) return;
    this.read.value = { ...this.read.value, [channel]: last };
    localStorage.setItem(this.readKey, JSON.stringify(this.read.value));
  }

  async older(channel: ChatChannel) {
    const before = this.messages.value[channel]?.[0]?.id ?? Number.MAX_SAFE_INTEGER;
    const { messages, more } = await this.deps.request("history", { channel, before });
    const known = new Set((this.messages.value[channel] ?? []).map((m) => m.id));
    batch(() => {
      this.messages.value = {
        ...this.messages.value,
        [channel]: [...messages.filter((m) => !known.has(m.id)), ...(this.messages.value[channel] ?? [])],
      };
      const next = new Set(this.more.value);
      if (more) next.add(channel);
      else next.delete(channel);
      this.more.value = next;
    });
  }

  async send(channel: ChatChannel, text: string, attachment: Attachment | null) {
    let file: string | null = null;
    if (attachment) file = await this.upload(attachment);
    await this.deps.request("say", {
      channel, text, file,
      w: attachment?.w ?? 0, h: attachment?.h ?? 0, name: attachment?.name ?? "",
    });
  }

  react(id: number, emoji: string) {
    return this.deps.request("react", { id, emoji });
  }

  remove(id: number) {
    return this.deps.request("unsay", { id });
  }

  edit(id: number, text: string) {
    return this.deps.request("edit", { id, text });
  }

  fileUrl(id: string) {
    return `/api/files/${id}`;
  }

  private async upload(a: Attachment) {
    const res = await fetch("/api/files", {
      method: "POST",
      headers: { "Content-Type": a.type },
      body: a.blob,
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
    if (!res.ok || !body.id) throw new Error(body.error ?? "Não foi possível enviar o arquivo");
    return body.id;
  }
}

/**
 * Confere o arquivo e reduz fotos grandes. Fotos JPEG sempre passam pelo
 * canvas: isso também tira os metadados, como o local onde foram tiradas.
 */
export async function prepare(file: File): Promise<Attachment> {
  const type = file.type === "image/jpg" ? "image/jpeg" : file.type;
  if (!isFileType(type)) throw new Error("Dá para enviar imagens, GIFs e vídeos MP4 ou WebM.");
  if (type.startsWith("video/")) {
    if (file.size > FILE_MAX) throw new Error("O vídeo passa de 10 MB.");
    const { w, h } = await videoSize(file);
    return { blob: file, type, name: file.name, w, h, preview: URL.createObjectURL(file) };
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Não foi possível abrir essa imagem.");
  });
  let { width: w, height: h } = bitmap;
  let blob: Blob = file;
  let outType: FileType = type;
  const still = type === "image/jpeg" || type === "image/png";
  if (still && (type === "image/jpeg" || file.size > RECOMPRESS_OVER || Math.max(w, h) > MAX_SIDE)) {
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    w = Math.round(w * scale);
    h = Math.round(h * scale);
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
    // Navegadores que não sabem gerar WebP devolvem PNG; aí JPEG sai menor.
    if (blob.type !== "image/webp") blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
    outType = blob.type as FileType;
  }
  bitmap.close();
  if (blob.size > FILE_MAX) throw new Error("A imagem passa de 10 MB.");
  const name = outType === type ? file.name : file.name.replace(/\.[^.]*$/, "") + (outType === "image/webp" ? ".webp" : ".jpg");
  return { blob, type: outType, name, w, h, preview: URL.createObjectURL(blob) };
}

function videoSize(file: Blob) {
  return new Promise<{ w: number; h: number }>((ok) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(file);
    const done = (w = 0, h = 0) => {
      URL.revokeObjectURL(url);
      ok({ w, h });
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => done(video.videoWidth, video.videoHeight);
    video.onerror = () => done();
    video.src = url;
  });
}

/** Link de página do GIPHY vira o link direto do GIF, para aparecer no chat. */
/** Link do Klipy sozinho na mensagem (https://klipy.com/gifs/<nome>): o servidor acha o GIF pela API. */
export function klipyLink(text: string) {
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== "https:" || /\s/.test(text.trim())) return null;
  return /^(www\.)?klipy\.com$/.test(url.hostname) && /^\/gifs\/[a-z0-9][a-z0-9-]*\/?$/i.test(url.pathname) ? url.href : null;
}

const klipyCache = new Map<string, Promise<{ src: string; type: "image" | "video" } | null>>();
/** O GIF de um link do Klipy (uma consulta por link enquanto a página está aberta), ou null. */
export function klipyGif(link: string) {
  let found = klipyCache.get(link);
  if (!found) {
    found = fetch(`/api/gif?url=${encodeURIComponent(link)}`)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    klipyCache.set(link, found);
  }
  return found;
}

export function gifUrl(text: string) {
  const url = URL.parse(text.trim());
  if (!url || url.protocol !== "https:" || /\s/.test(text.trim())) return null;
  const giphy = url.hostname.endsWith("giphy.com") && url.pathname.match(/^\/(?:gifs|stickers)\/(?:[\w-]*-)?(\w+)\/?$/);
  if (giphy) return `https://media.giphy.com/media/${giphy[1]}/giphy.gif`;
  if (/\.(gif|png|jpe?g|webp|avif)$/i.test(url.pathname)) return url.href;
  return null;
}
