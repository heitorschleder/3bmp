import { HashIcon, ImagePlusIcon, LoaderCircleIcon, SendHorizontalIcon, Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CHAT_TEXT_MAX, FILE_TYPES, TEXT_CHANNEL, type ChatChannel, type ChatMessage } from "../../shared/protocol";
import { avatar } from "../bitmap";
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
          return <Message key={m.id} message={m} grouped={grouped} mine={m.author === me} chat={chat} />;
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

function Message({ message: m, grouped, mine, chat }: { message: ChatMessage; grouped: boolean; mine: boolean; chat: ChatClient }) {
  const time = new Date(m.at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const gif = !m.file ? gifUrl(m.text) : null;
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
      aria-label={`${m.nick}, ${time}`}>
      {grouped ? <span /> : <img src={avatar(m.nick)} alt="" class="pixelated mt-0.5 size-8 rounded-sm" />}
      <div class="min-w-0">
        {!grouped && (
          <p class="flex items-baseline gap-2">
            <b class="truncate text-sm font-medium">{m.nick}</b>
            <time class="text-xs text-muted-foreground" dateTime={new Date(m.at).toISOString()}>{time}</time>
          </p>
        )}
        {gif ? <Picture src={gif} href={m.text.trim()} alt="GIF" /> : m.text && <Text text={m.text} />}
        {m.file && <FileView message={m} chat={chat} />}
      </div>
      {mine && (
        <Button variant="ghost" size="icon" aria-label="Apagar mensagem" title="Apagar mensagem" onClick={remove}
          className="absolute top-0 right-2 size-7 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:hidden">
          <Trash2Icon />
        </Button>
      )}
    </article>
  );
}

const URL_RE = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'”]/g;

/** Texto com os links clicáveis. */
function Text({ text }: { text: string }) {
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
  return <p class="text-sm whitespace-pre-wrap break-words">{parts}</p>;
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
