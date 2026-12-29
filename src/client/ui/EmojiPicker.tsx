import { ClockIcon, SearchIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** [emoji, nome, palavras de busca sem acento]. Gerado por scripts/emojis.ts. */
type Item = readonly [string, string, string];
interface Group { name: string; emojis: Item[] }

/** Os mais usados pelo grupo, para quem ainda não tem recentes (e enquanto a lista completa carrega). */
const STARTERS: Item[] = ["👍", "😂", "❤️", "🔥", "😮", "😢", "💀", "🎯", "🤣", "😭", "👀", "🫡", "🗿", "🐐", "💯", "🎉"]
  .map((e) => [e, "", ""] as const);
/** Ícone da aba de cada categoria. */
const TAB_ICON: Record<string, string> = {
  "Carinhas e emoções": "😀", Pessoas: "👋", "Animais e natureza": "🐶", "Comida e bebida": "🍔",
  "Viagens e lugares": "🚗", Atividades: "⚽", Objetos: "💡", Símbolos: "❤️", Bandeiras: "🏁",
};
const RECENT_KEY = "emojiRecent";
const RECENT_MAX = 24;

let loading: Promise<Group[]> | null = null;
/** A lista completa (uns 45 KB) só é baixada quando alguém abre o seletor pela primeira vez. */
function loadGroups() {
  loading ??= import("../emojis.json").then((m) => (m.default as unknown as { groups: Group[] }).groups);
  loading.catch(() => (loading = null));
  return loading;
}

function recent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((e) => typeof e === "string").slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
function remember(emoji: string) {
  localStorage.setItem(RECENT_KEY, JSON.stringify([emoji, ...recent().filter((e) => e !== emoji)].slice(0, RECENT_MAX)));
}

/** Resultados da busca: nome igual, depois nome que começa assim, palavra do nome, palavra-chave e o resto. */
function rank(all: readonly Item[], q: string) {
  const score = (e: Item) => {
    const name = plain(e[1]);
    if (name === q) return 5;
    if (name.startsWith(q)) return 4;
    if (name.split(" ").some((w) => w.startsWith(q))) return 3;
    if (e[2].split(" ").some((w) => w.startsWith(q))) return 2;
    return e[2].includes(q) ? 1 : 0;
  };
  return all.map((e) => [score(e), e] as const).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).map(([, e]) => e);
}

const plain = (s: string) => s.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

/**
 * Seletor de emojis no estilo do Discord: busca em português, recentes, abas por categoria e o
 * nome do emoji embaixo. Serve para reagir e para pôr emoji no texto.
 */
export function EmojiPicker({ onPick, children, label = "Escolher emoji", side = "top", align = "end" }: {
  onPick(emoji: string): void; children: preact.ComponentChildren; label?: string;
  side?: "top" | "bottom"; align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side={side} align={align} className="w-[22rem] max-w-[calc(100vw-1rem)] p-0" aria-label={label}>
        {open && <Panel onPick={(e) => { remember(e); onPick(e); setOpen(false); }} />}
      </PopoverContent>
    </Popover>
  );
}

function Panel({ onPick }: { onPick(emoji: string): void }) {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<Item | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    loadGroups().then((g) => alive && setGroups(g), () => {});
    search.current?.focus();
    return () => void (alive = false);
  }, []);

  // Nome de cada emoji, para mostrar o dos recentes também.
  const byEmoji = useMemo(() => new Map((groups ?? []).flatMap((g) => g.emojis.map((e) => [e[0], e] as const))), [groups]);
  const recents = recent().map((e) => byEmoji.get(e) ?? ([e, "", ""] as const));
  const sections: Group[] = [
    { name: recents.length ? "Recentes" : "Mais usados", emojis: recents.length ? recents : STARTERS.map((e) => byEmoji.get(e[0]) ?? e) },
    ...(groups ?? []),
  ];
  const q = plain(query);
  const found = q ? rank((groups ?? []).flatMap((g) => g.emojis), q) : null;

  const jump = (i: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-section="${i}"]`);
    if (el && scroller.current) scroller.current.scrollTop = el.offsetTop - scroller.current.offsetTop;
  };

  const grid = (items: readonly Item[]) => (
    <div class="grid grid-cols-8 gap-0.5 px-2">
      {items.map((e) => (
        <button key={e[0]} type="button" aria-label={e[0]} title={e[1] || undefined}
          onClick={() => onPick(e[0])} onMouseEnter={() => setHover(e)} onFocus={() => setHover(e)}
          class="grid aspect-square place-items-center rounded-md text-2xl leading-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-none">
          {e[0]}
        </button>
      ))}
    </div>
  );

  return (
    <div class="grid h-[26rem] grid-rows-[auto_auto_minmax(0,1fr)_auto]">
      <div class="p-2">
        <label class="flex items-center gap-2 rounded-md border bg-background px-2 focus-within:ring-2 focus-within:ring-ring/50">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input ref={search} value={query} onInput={(e) => setQuery(e.currentTarget.value)} placeholder="Buscar emoji"
            aria-label="Buscar emoji" class="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            onKeyDown={(e) => {
              // Enter na busca escolhe o primeiro resultado.
              if (e.key === "Enter" && found?.[0]) {
                e.preventDefault();
                onPick(found[0][0]);
              }
            }} />
        </label>
      </div>
      {!found && (
        <nav aria-label="Categorias" class="flex gap-0.5 border-b px-2 pb-1">
          {sections.map((s, i) => (
            <button key={s.name} type="button" title={s.name} aria-label={s.name} onClick={() => jump(i)}
              class="grid size-8 shrink-0 place-items-center rounded-md text-lg hover:bg-accent">
              {i === 0 ? <ClockIcon className="size-4 text-muted-foreground" /> : TAB_ICON[s.name] ?? s.emojis[0]?.[0]}
            </button>
          ))}
        </nav>
      )}
      <div ref={scroller} class="relative overflow-y-auto pb-2" style={found ? { gridRow: "2 / 4" } : undefined}>
        {found ? (
          found.length ? <div class="pt-1">{grid(found.slice(0, 400))}</div>
            : <p class="p-6 text-center text-sm text-muted-foreground">Nenhum emoji com “{query.trim()}”.</p>
        ) : (
          <>
            {sections.map((s, i) => (
              <section key={s.name} data-section={i} aria-label={s.name}>
                <h3 class="sticky top-0 z-10 bg-popover px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">{s.name}</h3>
                {grid(s.emojis)}
              </section>
            ))}
            {!groups && <p class="p-4 text-center text-sm text-muted-foreground">Carregando os emojis…</p>}
          </>
        )}
      </div>
      <div class="flex h-12 items-center gap-2 border-t px-3" aria-hidden>
        {hover ? <><span class="text-2xl">{hover[0]}</span><span class="truncate text-sm">{hover[1]}</span></>
          : <span class="text-sm text-muted-foreground">Passe o mouse num emoji para ver o nome</span>}
      </div>
    </div>
  );
}
