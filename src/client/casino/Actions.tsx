import { useEffect, useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import { canSplit } from "../../shared/blackjack";
import type { Action, TableView } from "../../shared/protocol";
import type { RoomClient } from "../room";
import { attempt, fmt } from "./Bank";

/**
 * Barra do prazo: esvazia até `deadline`. `total` é o prazo cheio da fase (15 s ou 20 s),
 * para a barra começar do ponto certo quando a pessoa abre a mesa no meio do prazo.
 */
export function Deadline({ deadline, total }: { deadline: number; total: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const left = Math.max(0, deadline - now);
  return (
    <div class="flex items-center gap-2">
      <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-black/40" aria-hidden>
        {/* A chave reinicia a animação a cada prazo novo. */}
        <Bar key={deadline} deadline={deadline} total={total} />
      </div>
      <span class="w-8 text-right font-display text-sm tabular-nums text-[#e3c47d]">{Math.ceil(Math.min(left, total) / 1000)} s</span>
    </div>
  );
}

/** A barra anda sozinha no CSS: o ponto de partida e a duração são lidos uma vez só, ao montar. */
function Bar({ deadline, total }: { deadline: number; total: number }) {
  const [style] = useState(() => {
    const left = Math.max(0, deadline - Date.now());
    return { "--from": String(Math.min(1, left / total)), animationDuration: `${left}ms` };
  });
  return <div class="casino-time h-full origin-left rounded-full bg-[#e3c47d]" style={style} />;
}

const ACTIONS: [Action, string][] = [["hit", "Pedir"], ["stand", "Parar"], ["double", "Dobrar"], ["split", "Dividir"]];

/** Os botões da vez: aparecem só para quem é a vez. Seguro na fase do seguro. */
export function Actions({ room, table, mine }: { room: RoomClient; table: TableView; mine: number }) {
  const [busy, setBusy] = useState(false);
  const seat = table.seats[mine]!;
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    await attempt(what);
    setBusy(false);
  };

  if (table.phase === "insurance" && seat.bet && seat.insurance === null) {
    return (
      <div class="flex flex-wrap items-center gap-2">
        <span class="text-sm">O dealer mostra um Ás. Seguro (metade da aposta): <b class="tabular-nums">{fmt(Math.floor(seat.bet.main / 2))}</b></span>
        <Button size="sm" disabled={busy} onClick={() => run(() => room.request("casinoInsurance", { take: true }))}>Fazer seguro</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(() => room.request("casinoInsurance", { take: false }))}>Sem seguro</Button>
      </div>
    );
  }

  const turn = table.turn;
  if (table.phase !== "playing" || turn?.seat !== mine) return null;
  const hand = seat.hands[turn.hand]!;
  const allowed: Record<Action, boolean> = {
    hit: true, stand: true, double: hand.cards.length === 2, split: canSplit(hand.cards, seat.hands.length),
  };
  return (
    <div class="flex flex-wrap items-center gap-2">
      <span class="mr-1 font-display text-lg tracking-wide text-[#e3c47d]">
        Sua vez{seat.hands.length > 1 ? `, mão ${turn.hand + 1}` : ""}
      </span>
      {ACTIONS.map(([action, label]) => (
        <Button key={action} size="lg" variant={action === "hit" ? "default" : "secondary"} className="min-w-20 font-display text-lg tracking-wide"
          disabled={busy || !allowed[action]} onClick={() => run(() => room.request("casinoAct", { action }))}>
          {label}
        </Button>
      ))}
    </div>
  );
}
