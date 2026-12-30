import { useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CASINO } from "../../shared/blackjack";
import { POWERS, may } from "../../shared/powers";
import type { HallEntry } from "../../shared/protocol";
import type { RoomClient } from "../room";
import { attempt, fmt, pts } from "./Bank";

const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;
const day = (ms: number) => new Date(ms).toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: "numeric" });

/** Botão "Ranking" e o dialog com o ranking da temporada e o histórico das temporadas. */
export function Ranking({ room }: { room: RoomClient }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"ranking" | "seasons">("ranking");
  const [hall, setHall] = useState<HallEntry[] | null>(null);
  const ranking = room.ranking.value;
  const boss = may(room.actor.value, POWERS.CASINO);
  const nick = (id: string) => room.accountOf(id)?.nick ?? "Conta removida";

  const showSeasons = async () => {
    setTab("seasons");
    setHall(null);
    try {
      setHall((await room.request("casinoHall", {})).hall);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não deu certo");
      setHall([]);
    }
  };
  const forgive = (account: string, debt: number) => {
    if (!confirm(`Perdoar a dívida de ${nick(account)} (${fmt(debt)})?`)) return;
    void attempt(() => room.request("casinoForgive", { account }));
  };
  const season = async () => {
    const midRound = !["idle", "settled"].includes(room.casino.value?.phase ?? "idle");
    if (!confirm(`Começar uma nova temporada? Todo mundo volta a ${fmt(CASINO.start)}, e o campeão e o PASPALHO desta vão para o histórico.`)) return;
    if (await attempt(() => room.request("casinoSeason", {})) && midRound) toast.success("A nova temporada começa no fim desta rodada");
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button size="sm" variant="secondary" onClick={() => {
        setTab("ranking");
        setOpen(true);
      }}>Ranking</Button>
      <DialogContent className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_auto_minmax(0,1fr)_auto] sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl tracking-wide">Ranking do Cassino</DialogTitle>
          <DialogDescription>Temporada {ranking?.season ?? 1}. Os pontos contam só o que foi ganho: fichas menos dívida menos as 1.000 do começo.</DialogDescription>
        </DialogHeader>
        <div role="tablist" aria-label="O que ver no ranking" class="flex gap-1 border-b">
          <RankTab selected={tab === "ranking"} onSelect={() => setTab("ranking")}>Ranking</RankTab>
          <RankTab selected={tab === "seasons"} onSelect={showSeasons}>Temporadas</RankTab>
        </div>
        <div role="tabpanel" class="-mx-2 min-h-0 overflow-y-auto px-2">
          {tab === "ranking" ? (
            <ol aria-label="Ranking" class="grid gap-1">
              {ranking?.rows.map((row, i) => {
                const king = ranking.richest === row.account;
                const clown = ranking.paspalho === row.account;
                return (
                  <li key={row.account} class={`grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-1.5 ${king ? "bg-[#e3c47d]/10" : clown ? "bg-[#e0796f]/10" : ""}`}>
                    <span class="text-right font-display text-lg tabular-nums text-muted-foreground">{i + 1}</span>
                    <div class="min-w-0">
                      <p class="flex flex-wrap items-center gap-x-2 font-medium">
                        <span class="truncate">{nick(row.account)}</span>
                        {king && <span title="Mais rico do 3BMP">👑</span>}
                        {clown && <span class="rounded bg-[#e0796f]/20 px-1.5 font-display text-sm tracking-wide text-[#f0a79f]">PASPALHO 🤡</span>}
                      </p>
                      <p class="text-xs text-muted-foreground tabular-nums">
                        Fichas {fmt(row.chips)}
                        {row.debt > 0 && `, dívida ${fmt(row.debt)}`}
                        {row.loans > 0 && `, ${plural(row.loans, "empréstimo", "empréstimos")}`}
                        {row.best > 0 && `, maior prêmio ${fmt(row.best)}`}
                      </p>
                      {boss && row.debt > 0 && (
                        <Button size="xs" variant="ghost" className="-ml-2 text-[#f0a79f]" onClick={() => forgive(row.account, row.debt)}>
                          Perdoar dívida de {nick(row.account)}
                        </Button>
                      )}
                    </div>
                    <span class={`font-display text-xl font-semibold tabular-nums ${row.balance < 0 ? "text-[#e0796f]" : "text-foreground"}`}>{pts(row.balance)}</span>
                  </li>
                );
              })}
            </ol>
          ) : hall === null ? (
            <p class="py-4 text-sm text-muted-foreground">Carregando…</p>
          ) : hall.length === 0 ? (
            <p class="py-4 text-sm text-muted-foreground">Nenhuma temporada terminou ainda. Quando alguém com o poder começar uma nova, o campeão e o PASPALHO desta aparecem aqui.</p>
          ) : (
            <ol aria-label="Temporadas" class="grid gap-2">
              {hall.map((entry) => (
                <li key={entry.season} class="rounded-md border px-3 py-2">
                  <p class="flex items-baseline justify-between gap-2">
                    <span class="font-display text-lg tracking-wide">Temporada {entry.season}</span>
                    <span class="text-xs text-muted-foreground">terminou em {day(entry.ended)}</span>
                  </p>
                  {entry.top.length === 0 ? (
                    <p class="text-sm text-muted-foreground">Todo mundo terminou empatado.</p>
                  ) : (
                    <div class="mt-1 grid gap-x-6 gap-y-2 sm:grid-cols-2">
                      <Podium title="Os 3 primeiros" people={entry.top} marks={["👑", "🥈", "🥉"]} />
                      {entry.bottom.length > 0 && <Podium title="Os 3 últimos" people={entry.bottom} marks={["🤡", "", ""]} />}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </div>
        {boss && (
          <div class="flex justify-end border-t pt-3">
            <Button variant="destructive" size="sm" onClick={season}>Nova temporada</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Uma lista curta da temporada: posição (ou marca), apelido e saldo final. */
function Podium({ title, people, marks }: { title: string; people: HallEntry["top"]; marks: string[] }) {
  return (
    <div>
      <p class="text-xs text-muted-foreground">{title}</p>
      <ol aria-label={title} class="grid gap-0.5">
        {people.map((p, i) => (
          <li key={p.account} class="flex items-baseline gap-2 text-sm">
            <span class="w-5 text-center">{marks[i]}</span>
            <span class="min-w-0 flex-1 truncate">{p.nick}</span>
            <span class={`font-display tabular-nums ${p.balance < 0 ? "text-[#e0796f]" : ""}`}>{pts(p.balance)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function RankTab({ selected, onSelect, children }: { selected: boolean; onSelect(): void; children: preact.ComponentChildren }) {
  return (
    <button type="button" role="tab" aria-selected={selected} onClick={onSelect}
      class="-mb-px border-b-2 border-transparent px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground aria-selected:border-[#e3c47d] aria-selected:text-foreground">
      {children}
    </button>
  );
}
