import { SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "preact/hooks";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ChatMessage } from "../../shared/protocol";
import type { RoomClient } from "../room";
import { channelLabel } from "./ChatPanel";
import { Avatar } from "./People";

/** Botão que abre a busca de mensagens: canais e as suas conversas privadas, inclusive as fechadas. */
export function SearchButton({ room }: { room: RoomClient }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        class="mx-2 mt-2 flex h-8 items-center gap-2 rounded-md border bg-background px-2 text-left text-sm text-muted-foreground hover:bg-accent">
        <SearchIcon className="size-4 shrink-0" aria-hidden />Buscar mensagens
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Buscar mensagens</DialogTitle>
            <DialogDescription>Nos canais e nas suas conversas privadas, inclusive as que você fechou.</DialogDescription>
          </DialogHeader>
          {open && <Results room={room} onPick={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function Results({ room, onPick }: { room: RoomClient; onPick(): void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState("");
  const run = useRef(0);

  // Busca enquanto digita, com uma pausa curta para não pedir a cada letra.
  useEffect(() => {
    const text = q.trim();
    const mine = ++run.current;
    if (text.length < 2) return void (setFound(null), setError(""));
    const t = setTimeout(() => {
      room.chat.search(text).then(
        ({ messages }) => mine === run.current && (setFound(messages), setError("")),
        (e: Error) => mine === run.current && setError(e.message),
      );
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (
    <>
      <label class="flex items-center gap-2 rounded-md border bg-background px-2 focus-within:ring-2 focus-within:ring-ring/50">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <input autoFocus value={q} onInput={(e) => setQ(e.currentTarget.value)} placeholder="Palavras da mensagem"
          aria-label="Buscar nas mensagens" class="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
      </label>
      <div class="min-h-24 overflow-y-auto" aria-live="polite">
        {error ? <p class="p-4 text-center text-sm text-destructive">{error}</p>
          : !found ? <p class="p-4 text-center text-sm text-muted-foreground">Digite pelo menos 2 letras.</p>
          : !found.length ? <p class="p-4 text-center text-sm text-muted-foreground">Nenhuma mensagem com “{q.trim()}”.</p>
          : (
            <ul class="grid gap-1" aria-label="Resultados">
              {found.map((m) => {
                const author = room.accountOf(m.author);
                const nick = author?.nick ?? m.nick;
                const when = new Date(m.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
                return (
                  <li key={m.id}>
                    <button type="button" onClick={() => { onPick(); void room.chat.reveal(m); }}
                      class="grid w-full grid-cols-[2rem_minmax(0,1fr)] gap-x-2 rounded-md p-2 text-left hover:bg-accent">
                      <Avatar room={room} nick={nick} avatar={author ? author.avatar : m.avatar} className="size-8" />
                      <span class="min-w-0">
                        <span class="flex items-baseline gap-2 text-xs text-muted-foreground">
                          <b class="truncate text-sm font-medium text-foreground">{nick}</b>
                          <span class="truncate">em {channelLabel(m.channel, room)}</span>
                          <span class="ml-auto shrink-0">{when}</span>
                        </span>
                        <span class="line-clamp-2 text-sm break-words">{mark(room.readable(m.text) || "Arquivo", words)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
      </div>
    </>
  );
}

/** Destaca as palavras buscadas no trecho. */
function mark(text: string, words: string[]) {
  if (!words.length) return text;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i} class="rounded-sm bg-primary/30 text-foreground">{part}</mark> : part));
}
