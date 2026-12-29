import { HashIcon, ImagePlusIcon, LockIcon, SmileIcon, LoaderCircleIcon, PencilIcon, SendHorizontalIcon, SmilePlusIcon, Trash2Icon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CHAT_TEXT_MAX, FILE_TYPES, TEXT_CHANNEL, dmOther, isDm, type ChatChannel, type ChatMessage } from "../../shared/protocol";
import { POWERS, isAdminOf, may } from "../../shared/powers";
import { findMentions, typingMention } from "../../shared/mentions";
import { Avatar, UserCard } from "./People";
import { EmojiPicker } from "./EmojiPicker";
import { gifUrl, klipyGif, klipyLink, prepare, type Attachment, type ChatClient } from "../chat";
import type { RoomClient } from "../room";

/** Mensagens seguidas da mesma pessoa, com menos que isso entre elas, ficam no mesmo bloco. */
const GROUP_MS = 5 * 60 * 1000;

export const channelLabel = (c: ChatChannel, room: RoomClient) =>
  isDm(c) ? `conversa com ${room.accountOf(dmOther(c, room.me.value))?.nick ?? "alguém"}` : c === TEXT_CHANNEL ? c : `chat de ${c}`;

/** Painel de um canal de texto. No celular cobre a tela; no computador fica à direita das telas. */
export function ChatPanel({ room, channel }: { room: RoomClient; channel: ChatChannel }) {
  const chat = room.chat;
  const messages = chat.messages.value[channel] ?? [];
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
  // Mensagem vinda da busca: rola até ela e pisca o destaque.
  const focus = chat.focus.value;
  useLayoutEffect(() => {
    if (focus === null) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-message="${focus}"]`);
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: "center" });
    const t = setTimeout(() => (chat.focus.value = null), 2500);
    return () => clearTimeout(t);
  }, [focus, messages.length, channel]);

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
    <section aria-label={channelLabel(channel, room)}
      class="relative flex min-h-0 flex-1 flex-col bg-card max-md:fixed max-md:inset-0 max-md:z-40"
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
        {isDm(channel) ? <LockIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          : <HashIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <h2 class="min-w-0 flex-1 truncate font-medium">
          {channelLabel(channel, room)}
          {isDm(channel) && <span class="ml-2 text-xs font-normal text-muted-foreground">só vocês dois veem</span>}
        </h2>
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
          return <Message key={m.id} message={m} grouped={grouped} mine={m.author === me} room={room} />;
        })}
      </div>

      <Composer handle={composer} room={room} channel={channel} disabled={room.status.value !== "open"}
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
  // Numa conversa privada só o autor edita ou apaga: a moderação não entra lá.
  const canEdit = mine || (!isDm(m.channel) && may(room.actor.value, POWERS.EDIT, target));
  const canDelete = mine || (!isDm(m.channel) && may(room.actor.value, POWERS.DELETE, target));
  const forMe = chat.mentionsMe(m);
  const remove = async () => {
    if (!confirm("Apagar esta mensagem para todos?")) return;
    try {
      await chat.remove(m.id);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível apagar a mensagem");
    }
  };
  return (
    <article data-message={m.id} aria-current={chat.focus.value === m.id ? "true" : undefined}
      class={`group relative grid grid-cols-[2rem_minmax(0,1fr)] gap-x-2 border-l-2 px-3 transition-colors duration-700 hover:bg-accent/40 aria-[current]:bg-primary/20 ${grouped ? "py-0.5" : "pt-2 pb-0.5"} ${forMe ? "border-amber-400 bg-amber-400/10" : "border-transparent"}`}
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
          : !m.file && !editing && klipyLink(m.text) ? <KlipyGif link={klipyLink(m.text)!} edited={!!m.edited} />
          : m.text && <Text text={m.text} edited={!!m.edited} room={room} />}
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

/** Texto com os links clicáveis e as marcações (`@login`) mostrando o apelido atual. */
function Text({ text, edited, room }: { text: string; edited?: boolean; room?: RoomClient }) {
  const parts: preact.ComponentChildren[] = [];
  const mentions = room ? findMentions(text, room.accounts.value) : [];
  // Pedaço de texto sem link: as marcações viram o apelido destacado, que abre o cartão.
  const plain = (from: number, to: number) => {
    let at = from;
    for (const m of mentions) {
      if (m.start < from || m.end > to) continue;
      parts.push(text.slice(at, m.start));
      const account = room!.accountOf(m.account);
      const me = m.account === room!.me.value;
      parts.push(
        <UserCard room={room!} account={m.account} side="top">
          <button type="button" title={`@${account?.username ?? ""}`}
            class={`rounded px-0.5 font-medium ${me ? "bg-amber-400/25 text-amber-200" : "bg-primary/15 text-sky-200"} hover:underline`}>
            @{account?.nick ?? text.slice(m.start + 1, m.end)}
          </button>
        </UserCard>,
      );
      at = m.end;
    }
    parts.push(text.slice(at, to));
  };
  let last = 0;
  for (const match of text.matchAll(URL_RE)) {
    plain(last, match.index);
    parts.push(
      <a href={match[0]} target="_blank" rel="noopener noreferrer" class="text-sky-300 underline underline-offset-2 break-all">
        {match[0]}
      </a>,
    );
    last = match.index + match[0].length;
  }
  plain(last, text.length);
  return (
    <p class="text-sm whitespace-pre-wrap break-words">
      {parts}{edited && <span class="ml-1 text-xs text-muted-foreground">(editada)</span>}
    </p>
  );
}

/** Link do Klipy: mostra o link até o GIF chegar, e fica como link se não houver GIF. */
function KlipyGif({ link, edited }: { link: string; edited: boolean }) {
  const [gif, setGif] = useState<{ src: string; type: "image" | "video" } | null>(null);
  useEffect(() => {
    let alive = true;
    void klipyGif(link).then((g) => alive && setGif(g));
    return () => void (alive = false);
  }, [link]);
  if (!gif) return <Text text={link} edited={edited} />;
  if (gif.type === "video") {
    return (
      <a href={link} target="_blank" rel="noopener noreferrer" class="mt-1 block w-fit">
        <video src={gif.src} autoplay loop muted playsInline aria-label="GIF" class="h-auto max-h-80 w-auto max-w-full rounded-md" />
      </a>
    );
  }
  return <Picture src={gif.src} href={link} alt="GIF" />;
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

/** Contas para o autocompletar: batem pelo login ou por uma palavra do apelido; online primeiro. */
function suggest(room: RoomClient, query: string) {
  const me = room.me.value;
  const online = new Set(room.peers.value.map((p) => p.id));
  const words = (nick: string) => nick.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/\s+/);
  return room.accounts.value
    .filter((a) => a.id !== me && (a.username.startsWith(query) || words(a.nick).some((w) => w.startsWith(query))))
    .sort((a, b) => Number(online.has(b.id)) - Number(online.has(a.id))
      || Number(b.username.startsWith(query)) - Number(a.username.startsWith(query))
      || a.nick.localeCompare(b.nick, "pt-BR", { sensitivity: "base" }))
    .slice(0, 6);
}

function Composer({ handle, room, channel, disabled, onSent }: {
  handle: { current: { attach(f: File): void } | null }; room: RoomClient; channel: ChatChannel; disabled: boolean; onSent(): void;
}) {
  const chat = room.chat;
  const [text, setText] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState<"" | "preparing" | "sending">("");
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // Autocompletar de marcação: o `@algo` antes do cursor abre a lista de contas.
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const typing = typingMention(text, caret);
  const options = typing && dismissed !== typing.start ? suggest(room, typing.query) : [];
  const listId = `marcar-${channel}`;
  const track = (el: HTMLTextAreaElement) => setCaret(el.selectionStart ?? el.value.length);
  // Cursor a pôr logo depois de escolher alguém. Vai no layout effect, antes da próxima tecla:
  // com um quadro de atraso, quem continuava digitando via as primeiras letras irem para o fim.
  const pendingCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = input.current;
    const at = pendingCaret.current;
    if (!el || at === null) return;
    pendingCaret.current = null;
    el.focus();
    el.setSelectionRange(at, at);
  }, [text]);
  /** Põe um emoji onde está o cursor. */
  const insertEmoji = (emoji: string) => {
    const el = input.current;
    const from = el?.selectionStart ?? text.length;
    const to = el?.selectionEnd ?? text.length;
    const next = text.slice(0, from) + emoji + text.slice(to);
    if (next.length > CHAT_TEXT_MAX) return;
    pendingCaret.current = from + emoji.length;
    setText(next);
    setCaret(from + emoji.length);
  };
  const pick = (username: string) => {
    if (!typing) return;
    const before = `${text.slice(0, typing.start)}@${username} `;
    const after = text.slice(caret).replace(/^\s+/, "");
    pendingCaret.current = before.length;
    setText(before + after);
    setCaret(before.length);
    setActive(0);
  };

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
      const sent = text;
      await chat.send(channel, sent, attachment);
      // O que foi digitado enquanto a mensagem ia não se perde: só limpa se a caixa ainda tem o enviado.
      setText((now) => (now === sent ? "" : now));
      setCaret(0);
      setAttachment(null);
      onSent();
      // Notificação do sistema para quando alguém marcar você com a janela fora de foco. O navegador
      // só deixa pedir depois de um gesto da pessoa, e mandar mensagem é um bom momento.
      if (typeof Notification !== "undefined" && Notification.permission === "default") void Notification.requestPermission();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível enviar a mensagem");
    } finally {
      setBusy("");
      input.current?.focus();
    }
  };

  return (
    <form class="relative grid gap-2 border-t p-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      {options.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Marcar alguém"
          class="absolute right-2 bottom-full left-2 z-20 mb-1 grid gap-0.5 rounded-md border bg-popover p-1 shadow-lg">
          {options.map((a, i) => (
            <li key={a.id} id={`${listId}-${a.id}`} role="option" aria-selected={i === active % options.length}
              onMouseDown={(e) => { e.preventDefault(); pick(a.username); }}
              onMouseEnter={() => setActive(i)}
              class="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-sm aria-selected:bg-accent">
              <Avatar room={room} nick={a.nick} avatar={a.avatar} className="size-6" />
              <span class="truncate">{a.nick}</span>
              <span class="truncate text-xs text-muted-foreground">@{a.username}</span>
              {!room.peers.value.some((p) => p.id === a.id) && <span class="ml-auto text-xs text-muted-foreground">offline</span>}
            </li>
          ))}
        </ul>
      )}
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
          aria-label={`Mensagem para ${channelLabel(channel, room)}`} placeholder={`Mensagem para ${channelLabel(channel, room)}`}
          class="field-sizing-content max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-2 text-sm outline-none placeholder:text-muted-foreground"
          {...({ role: "combobox" } as object)} aria-autocomplete="list" aria-expanded={options.length > 0}
          aria-controls={options.length ? listId : undefined}
          aria-activedescendant={options.length ? `${listId}-${options[active % options.length]!.id}` : undefined}
          onInput={(e) => {
            setText(e.currentTarget.value);
            track(e.currentTarget);
            setActive(0);
          }}
          onKeyUp={(e) => {
            if (!["ArrowUp", "ArrowDown"].includes(e.key)) track(e.currentTarget);
          }}
          onClick={(e) => track(e.currentTarget)}
          onKeyDown={(e) => {
            if (options.length && !e.isComposing) {
              const n = options.length;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setActive((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pick(options[active % n]!.username);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setDismissed(typing!.start);
                return;
              }
            }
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
        <EmojiPicker onPick={insertEmoji} label="Pôr emoji na mensagem">
          <Button type="button" variant="ghost" size="icon" aria-label="Emoji" title="Emoji" disabled={!!busy}>
            <SmileIcon />
          </Button>
        </EmojiPicker>
        <Button type="submit" size="icon" aria-label="Enviar" title="Enviar"
          disabled={!!busy || disabled || (!text.trim() && !attachment)}>
          {busy === "sending" ? <LoaderCircleIcon className="animate-spin" /> : <SendHorizontalIcon />}
        </Button>
      </div>
    </form>
  );
}
