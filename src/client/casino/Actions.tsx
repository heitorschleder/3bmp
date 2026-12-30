import { useEffect, useState } from "preact/hooks";
import { Hand, Plus, Split } from "lucide-react";
import type { ComponentChildren } from "preact";
import { Button } from "@/components/ui/button";
import { canSplit, handValue } from "../../shared/blackjack";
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

// Cada jogada com cor e símbolo próprios, para achar o botão sem ler: pedir verde, parar vermelho, dobrar ouro, dividir azul.
const ACTIONS: [Action, string, ComponentChildren, string][] = [
  ["hit", "Pedir", <Plus class="size-6" strokeWidth={3} />, "from-[#2f9c63] to-[#1d6b42] shadow-[0_4px_0_#12422a] text-white"],
  ["stand", "Parar", <Hand class="size-6" strokeWidth={2.5} />, "from-[#c2453a] to-[#8c2a22] shadow-[0_4px_0_#561a15] text-white"],
  ["double", "Dobrar", <b class="font-display text-xl leading-none">2×</b>, "from-[#f0d58f] to-[#c8a45a] shadow-[0_4px_0_#7a6232] text-[#1a1408]"],
  ["split", "Dividir", <Split class="size-6" strokeWidth={2.5} />, "from-[#4a7fd0] to-[#2c5594] shadow-[0_4px_0_#1a3460] text-white"],
];

/** Botão grande de jogada: afunda ao clicar e fica apagado quando a jogada não vale. */
function Move({ label, icon, tone, disabled, onClick }: {
  label: string; icon: ComponentChildren; tone: string; disabled: boolean; onClick(): void;
}) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      class={`flex h-16 min-w-24 flex-col items-center justify-center gap-0.5 rounded-xl bg-gradient-to-b px-4 font-display text-lg tracking-wide transition-[transform,box-shadow,opacity] hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:outline-none active:translate-y-[3px] active:shadow-none disabled:pointer-events-none disabled:opacity-30 disabled:saturate-0 ${tone}`}>
      <span aria-hidden>{icon}</span>
      {label}
    </button>
  );
}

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
  const { total, soft } = handValue(hand.cards);
  return (
    <div class="flex flex-wrap items-center gap-x-5 gap-y-3">
      <div class="flex flex-col">
        <span class="font-display text-2xl leading-none tracking-wide text-[#e3c47d]">
          Sua vez{seat.hands.length > 1 ? `, mão ${turn.hand + 1}` : ""}
        </span>
        <span class="text-sm text-muted-foreground tabular-nums">
          Você tem <b class="font-display text-lg text-foreground">{soft && total < 21 ? `${total - 10}/${total}` : total}</b>
        </span>
      </div>
      <div class="flex flex-wrap gap-2.5">
        {ACTIONS.map(([action, label, icon, tone]) => (
          <Move key={action} label={label} icon={icon} tone={tone} disabled={busy || !allowed[action]}
            onClick={() => run(() => room.request("casinoAct", { action }))} />
        ))}
      </div>
    </div>
  );
}
