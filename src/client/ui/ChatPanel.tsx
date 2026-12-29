import { DownloadIcon, HashIcon, ImagePlusIcon, LoaderCircleIcon, PencilIcon, SendHorizontalIcon, SmilePlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CHAT_TEXT_MAX, FILE_TYPES, TEXT_CHANNEL, isEmoji, type ChatChannel, type ChatMessage } from "../../shared/protocol";
import { POWERS, isAdminOf, may } from "../../shared/powers";
import { Avatar } from "./People";
import { DOWNLOAD_URL, offerDownload } from "../desktop";
import { gifUrl, prepare, type Attachment, type ChatClient } from "../chat";
import type { RoomClient } from "../room";

/** Mensagens seguidas da mesma pessoa, com menos que isso entre elas, ficam no mesmo bloco. */
const GROUP_MS = 5 * 60 * 1000;

export const channelLabel = (c: ChatChannel) => (c === TEXT_CHANNEL ? c : `chat de ${c}`);

/** Painel de um canal de texto. No celular cobre a tela; no computador fica à direita das telas. */
export function ChatPanel({ room, channel }: { room: RoomClient; channel: ChatChannel }) {
  const chat = room.chat;
  const messages = chat.messages.value[channel];
  const me = room.me.value;
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [dragging, setDragging] = useState(false);
  const composer = useRef<{ attach(f: File): void }>(null);

  // Mensagem nova só desce a lista se a pessoa já estava no fim dela.
  useLayoutEffect(() => {
    const el = list.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, channel]);
  useEffect(() => {
    stick.current = true;
  }, [channel]);

  const loadOlder = async () => {
    const el = list.current!;
    const fromBottom = el.scrollHeight - el.scrollTop;
    try {
      await chat.older(channel);
      requestAnimationFrame(() => (el.scrollTop = el.scrollHeight - fromBottom));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível carregar as mensagens");
    }
  };

  return (
    <section aria-label={channelLabel(channel)}
      class="relative flex min-h-0 flex-col bg-card max-md:fixed max-md:inset-0 max-md:z-40 md:border-l"
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const file = e.dataTransfer?.files[0];
        if (file) composer.current?.attach(file);
      }}>
      <header class="flex items-center gap-2 border-b px-3 py-2">
        <HashIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 class="min-w-0 flex-1 truncate font-medium">{channelLabel(channel)}</h2>
        <Button variant="ghost" size="icon" aria-label="Fechar o chat" title="Fechar o chat" onClick={() => chat.show(null)}>
          <XIcon />
        </Button>
      </header>
      {offerDownload && (
        <div class="flex justify-end border-b px-3 py-1.5">
          <a href={DOWNLOAD_URL} title="Baixar o 3BMP para Windows"
            class="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            <DownloadIcon className="size-3.5" aria-hidden />Aqui galhofinha teu aplicativo
          </a>
        </div>
      )}

      <div ref={list} role="log" aria-label="Mensagens" class="min-h-0 flex-1 overflow-y-auto py-2"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}>
        {chat.more.value.has(channel) && (
          <div class="grid justify-center pb-2">
            <Button variant="ghost" size="sm" onClick={loadOlder}>Carregar mensagens anteriores</Button>
          </div>
        )}
        {messages.length === 0 && (
          <p class="px-4 py-8 text-center text-sm text-balance text-muted-foreground">
            Nenhuma mensagem ainda. Escreva a primeira, cole uma imagem ou arraste um arquivo para cá.
          </p>
        )}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const grouped = !!prev && prev.author === m.author && m.at - prev.at < GROUP_MS;
          return <Message key={m.id} message={m} grouped={grouped} mine={m.author === me} room={room} />;
        })}
      </div>

      <Composer handle={composer} chat={chat} channel={channel} disabled={room.status.value !== "open"}
        onSent={() => (stick.current = true)} />

      {dragging && (
        <div class="pointer-events-none absolute inset-2 grid place-items-center rounded-md border-2 border-dashed border-primary bg-background/80 text-sm">
          Solte para anexar
        </div>
      )}
    </section>
  );
}

function Message({ message: m, grouped, mine, room }: { message: ChatMessage; grouped: boolean; mine: boolean; room: RoomClient }) {
  const chat = room.chat;
  const [editing, setEditing] = useState(false);
  const time = new Date(m.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const gif = !m.file && !editing ? gifUrl(m.text) : null;
  // Nome e foto atuais de quem escreveu; se a conta sumiu, os da época.
  const author = room.accountOf(m.author);
  const nick = author?.nick ?? m.nick;
  const avatar = author ? author.avatar : m.avatar;
  const { tags, assigned } = room.tags.value;
  const target = { admin: isAdminOf(tags, assigned, m.author) };
  const canEdit = mine || may(room.actor.value, POWERS.EDIT, target);
  const canDelete = mine || may(room.actor.value, POWERS.DELETE, target);
  const remove = async () => {
    if (!confirm("Apagar esta mensagem para todos?")) return;
    try {
      await chat.remove(m.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível apagar a mensagem");
    }
  };
  return (
    <article class={`group relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 px-3 hover:bg-accent/40 ${grouped ? "py-0.5" : "pt-2 pb-0.5"}`}
      aria-label={`${nick}, ${time}`}>
      {grouped ? <span /> : <Avatar room={room} nick={nick} avatar={avatar} className="mt-0.5 size-8" />}
      <div class="min-w-0">
        {!grouped && (
          <p class="flex items-baseline gap-2">
            <b class="truncate text-sm font-medium">{nick}</b>
            <time class="text-xs text-muted-foreground" dateTime={new Date(m.at).toISOString()}>{time}</time>
          </p>
        )}
        {editing ? <EditBox message={m} chat={chat} onDone={() => setEditing(false)} />
          : gif ? <Picture src={gif} href={m.text.trim()} alt="GIF" />
          : m.text && <Text text={m.text} edited={!!m.edited} />}
        {m.file && <FileView message={m} chat={chat} />}
        <Reactions message={m} room={room} />
      </div>
      <div class="absolute top-0 right-2 flex gap-0.5 rounded-md bg-card opacity-0 shadow-sm group-hover:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-70">
        <EmojiPicker onPick={(e) => void react(chat, m.id, e)}>
          <Button variant="ghost" size="icon" aria-label="Reagir" title="Reagir" className="size-7"><SmilePlusIcon /></Button>
        </EmojiPicker>
        {canEdit && !editing && (
          <Button variant="ghost" size="icon" aria-label="Editar mensagem" title="Editar mensagem" onClick={() => setEditing(true)} className="size-7">
            <PencilIcon />
          </Button>
        )}
        {canDelete && (
          <Button variant="ghost" size="icon" aria-label="Apagar mensagem" title="Apagar mensagem" onClick={remove} className="size-7">
            <Trash2Icon />
          </Button>
        )}
      </div>
    </article>
  );
}

/** Caixa de edição no lugar do texto: Enter salva, Esc cancela. */
function EditBox({ message: m, chat, onDone }: { message: ChatMessage; chat: ChatClient; onDone(): void }) {
  const [text, setText] = useState(m.text);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const save = async () => {
    if (text.trim() === m.text.trim()) return onDone();
    setBusy(true);
    try {
      await chat.edit(m.id, text);
      onDone();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível editar a mensagem");
      setBusy(false);
    }
  };
  return (
    <div class="grid gap-1 py-1">
      <textarea value={text} maxLength={CHAT_TEXT_MAX} rows={Math.min(6, text.split("\n").length + 1)} aria-label="Novo texto da mensagem"
        ref={box} disabled={busy}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return onDone();
          if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            void save();
          }
        }}
        class="resize-none rounded-md border bg-background px-2 py-1.5 text-sm outline-none focus:ring-2 focus:ring-ring/50" />
      <p class="text-xs text-muted-foreground">Enter salva · Esc cancela</p>
    </div>
  );
}

async function react(chat: ChatClient, id: number, emoji: string) {
  try {
    await chat.react(id, emoji);
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Não foi possível reagir");
  }
}

const QUICK = ["👍", "😂", "❤️", "🔥", "😮", "😢", "💀", "🎯"];
const MORE = [
  "👎", "🤣", "😭", "😅", "🥲", "😎", "🤔", "👀", "😡", "🤯", "🥶", "😴",
  "🙏", "👏", "💪", "🤝", "🫡", "🤡", "🗿", "🐐", "🧠", "💯", "✅", "❌",
  "🎉", "🏆", "⚡", "💥", "🍻", "🍕", "🎮", "🔫", "💣", "🪖", "🇧🇷", "😈",
];

/** Emojis para reagir: os mais usados, mais alguns, e qualquer outro digitado (Win + . abre o seletor do Windows). */
function EmojiPicker({ onPick, children }: { onPick(emoji: string): void; children: preact.ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const [other, setOther] = useState("");
  const pick = (e: string) => {
    onPick(e);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side="top" align="end" className="grid w-auto gap-2 p-2" aria-label="Escolher emoji">
        <div class="grid grid-cols-8 gap-0.5">
          {[...QUICK, ...MORE].map((e) => (
            <button key={e} type="button" aria-label={e} onClick={() => pick(e)}
              class="grid size-8 place-items-center rounded-md text-xl hover:bg-accent">{e}</button>
          ))}
        </div>
        <form class="flex gap-1" onSubmit={(ev) => {
          ev.preventDefault();
          const e = other.trim();
          if (!isEmoji(e)) return void toast.error("Digite um emoji só");
          setOther("");
          pick(e);
        }}>
          <input value={other} onInput={(ev) => setOther(ev.currentTarget.value)} placeholder="Outro emoji" aria-label="Outro emoji"
            class="h-8 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring/50" />
          <Button type="submit" size="sm" variant="secondary" disabled={!other.trim()}>Reagir</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

function Reactions({ message: m, room }: { message: ChatMessage; room: RoomClient }) {
  if (!m.reactions.length) return null;
  const me = room.me.value;
  return (
    <ul class="mt-1 flex flex-wrap gap-1" aria-label="Reações">
      {m.reactions.map((r) => {
        const mine = r.by.includes(me);
        const names = r.by.map((id) => room.accountOf(id)?.nick ?? "alguém").join(", ");
        return (
          <li key={r.emoji}>
            <button type="button" aria-pressed={mine} title={names}
              aria-label={`${r.emoji} ${r.by.length}: ${names}`}
              onClick={() => void react(room.chat, m.id, r.emoji)}
              class="flex h-6 items-center gap-1 rounded-full border bg-background px-2 text-sm tabular-nums hover:border-muted-foreground aria-pressed:border-primary/70 aria-pressed:bg-primary/15">
              <span>{r.emoji}</span><span class="text-xs">{r.by.length}</span>
            </button>
          </li>
        );
      })}
      <li>
        <EmojiPicker onPick={(e) => void react(room.chat, m.id, e)}>
          <button type="button" aria-label="Adicionar reação" title="Adicionar reação"
            class="grid h-6 place-items-center rounded-full border border-dashed px-1.5 text-muted-foreground hover:text-foreground">
            <SmilePlusIcon className="size-3.5" />
          </button>
        </EmojiPicker>
      </li>
    </ul>
  );
}

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'”]/g;

/** Texto com os links clicáveis. */
function Text({ text, edited }: { text: string; edited?: boolean }) {
  const parts: preact.ComponentChildren[] = [];
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    parts.push(text.slice(last, match.index));
    parts.push(
      <a href={match[0]} target="_blank" rel="noopener noreferrer" class="text-sky-300 underline underline-offset-2 break-all">
        {match[0]}
      </a>,
    );
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return (
    <p class="text-sm whitespace-pre-wrap break-words">
      {parts}{edited && <span class="ml-1 text-xs text-muted-foreground">(editada)</span>}
    </p>
  );
}

function FileView({ message: m, chat }: { message: ChatMessage; chat: ChatClient }) {
  const file = m.file!;
  const [gone, setGone] = useState(!file.id);
  if (gone) return <p class="text-sm text-muted-foreground italic">Arquivo apagado para liberar espaço</p>;
  const src = chat.fileUrl(file.id);
  const box = file.w && file.h ? { width: file.w, height: file.h } : {};
  if (file.type.startsWith("video/")) {
    return (
      <video src={src} {...box} controls preload="metadata" playsInline onError={() => setGone(true)}
        class="mt-1 h-auto max-h-80 w-auto max-w-full rounded-md bg-black" aria-label={file.name || "Vídeo"} />
    );
  }
  return <Picture src={src} href={src} alt={file.name || "Imagem"} box={box} onGone={() => setGone(true)} />;
}

function Picture({ src, href, alt, box, onGone }: {
  src: string; href: string; alt: string; box?: { width?: number; height?: number }; onGone?(): void;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <Text text={href} />;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" class="mt-1 block w-fit">
      <img src={src} alt={alt} {...box} loading="lazy" decoding="async"
        onError={() => (onGone ? onGone() : setFailed(true))}
        class="h-auto max-h-80 w-auto max-w-full rounded-md" />
    </a>
  );
}

function Composer({ handle, chat, channel, disabled, onSent }: {
  handle: { current: { attach(f: File): void } | null }; chat: ChatClient; channel: ChatChannel; disabled: boolean; onSent(): void;
}) {
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState<"" | "preparing" | "sending">("");
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const attach = async (file: File) => {
    setBusy("preparing");
    try {
      const next = await prepare(file);
      setAttachment(next);
      input.current?.focus();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível anexar o arquivo");
    } finally {
      setBusy("");
    }
  };
  handle.current = { attach };

  useEffect(() => input.current?.focus(), [channel]);
  useEffect(() => () => { if (attachment) URL.revokeObjectURL(attachment.preview); }, [attachment]);

  const send = async () => {
    if (busy || disabled || (!text.trim() && !attachment)) return;
    setBusy("sending");
    try {
      await chat.send(channel, text, attachment);
      setText("");
      setAttachment(null);
      onSent();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível enviar a mensagem");
    } finally {
      setBusy("");
      input.current?.focus();
    }
  };

  return (
    <form class="grid gap-2 border-t p-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {attachment && (
        <div class="relative w-fit">
          {attachment.type.startsWith("video/")
            ? <video src={attachment.preview} muted class="max-h-32 rounded-md" aria-label={attachment.name} />
            : <img src={attachment.preview} alt={attachment.name} class="max-h-32 rounded-md" />}
          <Button type="button" variant="secondary" size="icon" aria-label="Tirar o anexo" title="Tirar o anexo"
            className="absolute -top-2 -right-2 size-6 rounded-full" onClick={() => setAttachment(null)}>
            <XIcon />
          </Button>
        </div>
      )}
      <div class="flex items-end gap-1 rounded-md border bg-background p-1 focus-within:ring-2 focus-within:ring-ring/50">
        <input ref={picker} type="file" accept={FILE_TYPES.join(",")} class="hidden" tabIndex={-1}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void attach(file);
          }} />
        <Button type="button" variant="ghost" size="icon" aria-label="Anexar imagem, GIF ou vídeo" title="Anexar imagem, GIF ou vídeo"
          disabled={!!busy} onClick={() => picker.current?.click()}>
          {busy === "preparing" ? <LoaderCircleIcon className="animate-spin" /> : <ImagePlusIcon />}
        </Button>
        <textarea ref={input} rows={1} maxLength={CHAT_TEXT_MAX} value={text}
          aria-label={`Mensagem para ${channelLabel(channel)}`} placeholder={`Mensagem para ${channelLabel(channel)}`}
          class="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm outline-none placeholder:text-muted-foreground"
          onInput={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          onPaste={(e) => {
            const file = [...(e.clipboardData?.files ?? [])][0];
            if (!file) return;
            e.preventDefault();
            void attach(file);
          }} />
        <Button type="submit" size="icon" aria-label="Enviar" title="Enviar"
          disabled={!!busy || disabled || (!text.trim() && !attachment)}>
          {busy === "sending" ? <LoaderCircleIcon className="animate-spin" /> : <SendHorizontalIcon />}
        </Button>
      </div>
    </form>
  );
}
