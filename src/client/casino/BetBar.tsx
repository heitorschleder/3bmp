import { useEffect, useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CASINO } from "../../shared/blackjack";
import type { RoomClient } from "../room";
import { attempt, fmt, walletOf } from "./Bank";
import {
  CHIP_COLOR, Disc, SPOT_LABEL, type Spot, addChip, clearPending, dragging, pending, rackOf, sum, takeChip, target,
} from "./chips";
import { tossChip } from "./motion";

interface Bet { main: number; pairs: number; three: number }

const SPOTS: Spot[] = ["main", "pairs", "three"];
const CHIP_TEXT: Record<number, string> = {
  1: "text-[#1a1408]", 5: "text-white", 25: "text-white", 50: "text-white", 100: "text-[#e3c47d]", 500: "text-white", 1000: "text-white text-sm",
};

/** A última aposta feita neste navegador, para "Repetir aposta". */
function lastBet(): Bet | null {
  try {
    const bet = JSON.parse(localStorage.getItem("casinoLastBet") ?? "null") as Bet | null;
    return bet && bet.main > 0 ? bet : null;
  } catch {
    return null;
  }
}

/** O campo de aposta sob o ponteiro: os da mesa e os da barra têm `data-drop`. */
function spotAt(x: number, y: number): HTMLElement | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]") ?? null;
}

/**
 * As fichas da banca e os três campos. Cada ficha vai para um campo clicando (no campo escolhido)
 * ou arrastando até o campo na mesa ou aqui na barra. As fichas na mão são as da banca de verdade:
 * a que vai para a aposta sai da pilha.
 */
export function BetBar({ room }: { room: RoomClient }) {
  const [busy, setBusy] = useState(false);
  const bet = pending.value;
  const spot = target.value;
  const repeat = lastBet();
  const chips = walletOf(room).chips;
  const rack = rackOf(chips);
  const used = (d: number) => SPOTS.reduce((n, s) => n + bet[s].filter((v) => v === d).length, 0);
  const left = (d: number) => (rack[d] ?? 0) - used(d);
  const total = sum(bet.main) + sum(bet.pairs) + sum(bet.three);
  const dragged = useRef(false);

  // Banca mudou (pagou a dívida, perdeu a rodada) e a aposta montada não cabe mais: começa de novo.
  useEffect(() => {
    if (CASINO.chips.some((d) => left(d) < 0)) clearPending();
  }, [chips]);
  // Saiu da vez de apostar: a aposta montada não fica para a próxima.
  useEffect(() => () => clearPending(), []);

  const put = (s: Spot, d: number, from: Element) => {
    if (left(d) <= 0) return;
    const error = addChip(s, d);
    if (error) {
      toast.error(error);
      return;
    }
    // A ficha voa da pilha até o campo na mesa (ou na barra, se a mesa não estiver à vista).
    const to = document.querySelector(`[data-drop="${s}"][data-seat-spot]`) ?? document.querySelector(`[data-drop="${s}"]`);
    if (to) tossChip(from, to, CHIP_COLOR[d]!);
  };

  // Arrastar com o ponteiro (mouse ou dedo): uma ficha fantasma segue o ponteiro e cai no campo de baixo.
  const grab = (e: PointerEvent, d: number) => {
    if (e.button !== 0 || left(d) <= 0) return;
    const start = { x: e.clientX, y: e.clientY };
    let ghost: HTMLElement | null = null;
    dragged.current = false;
    const move = (ev: PointerEvent) => {
      if (!ghost && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return;
      if (!ghost) {
        ghost = document.createElement("span");
        ghost.className = "pointer-events-none fixed top-0 left-0 z-50 -mt-6 -ml-6 grid size-12 place-items-center rounded-full border-[3px] border-dashed border-white/80 font-display font-semibold text-white shadow-[0_8px_18px_rgba(0,0,0,.6)]";
        ghost.style.background = CHIP_COLOR[d]!;
        ghost.textContent = String(d);
        document.body.append(ghost);
        dragged.current = true;
      }
      ghost.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px) scale(1.1)`;
      dragging.value = (spotAt(ev.clientX, ev.clientY)?.dataset.drop as Spot | undefined) ?? "none";
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      dragging.value = null;
      if (!ghost) return;
      ghost.remove();
      const zone = ev.type === "pointerup" ? spotAt(ev.clientX, ev.clientY) : null;
      if (!zone) return;
      const s = zone.dataset.drop as Spot;
      target.value = s;
      const error = addChip(s, d);
      if (error) toast.error(error);
      else tossChip(zone, zone, CHIP_COLOR[d]!);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  // All-in: todas as fichas na principal, mesmo acima do limite da mesa.
  const all = chips;
  const allIn = async () => {
    if (!confirm(`All-in: apostar todas as suas ${fmt(all)} fichas nesta rodada?`)) return;
    setBusy(true);
    await attempt(() => room.request("casinoBet", { main: all, pairs: 0, three: 0, allIn: true }));
    setBusy(false);
  };
  const place = async (b: Bet) => {
    setBusy(true);
    if (await attempt(() => room.request("casinoBet", b))) {
      localStorage.setItem("casinoLastBet", JSON.stringify(b));
      clearPending();
    }
    setBusy(false);
  };
  const amounts: Bet = { main: sum(bet.main), pairs: sum(bet.pairs), three: sum(bet.three) };

  return (
    <form class="flex flex-wrap items-end gap-x-5 gap-y-3" onSubmit={(e) => {
      e.preventDefault();
      void place(amounts);
    }}>
      <div class="flex flex-wrap items-end gap-1.5 sm:gap-2" role="group" aria-label="Fichas">
        {CASINO.chips.map((d) => {
          const n = Math.max(0, left(d));
          return (
            <div key={d} class="flex flex-col items-center gap-0.5">
              <button type="button" aria-label={`Ficha de ${d}`} disabled={n === 0}
                title={n ? `${n}× ${d}. Clique para pôr em ${SPOT_LABEL[spot]} ou arraste até um campo da mesa` : `Sem fichas de ${d}`}
                onPointerDown={(e) => grab(e, d)}
                onClick={(e) => {
                  if (dragged.current) {
                    dragged.current = false;
                    return;
                  }
                  put(spot, d, e.currentTarget);
                }}
                class={`relative grid size-12 touch-none place-items-center rounded-full font-display text-base font-semibold transition-transform select-none hover:-translate-y-0.5 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:translate-y-0 disabled:pointer-events-none disabled:opacity-25 ${CHIP_TEXT[d]} cursor-grab`}>
                {/* A pilha: até 4 fichas por baixo, conforme quantas ainda há. */}
                {Array.from({ length: Math.min(4, Math.max(1, n)) }, (_, i) => (
                  <Disc key={i} value={d} size={48} class="absolute top-0 left-0" style={{ transform: `translateY(${-i * 3}px)` }} />
                )).reverse()}
                <span class="relative" style={{ transform: `translateY(${-(Math.min(4, Math.max(1, n)) - 1) * 3}px)` }}>{d}</span>
              </button>
              <span class="text-[11px] tabular-nums text-muted-foreground">×{n}</span>
            </div>
          );
        })}
      </div>
      <div class="flex flex-wrap gap-1.5" role="group" aria-label="Onde as fichas clicadas caem">
        {SPOTS.map((s) => (
          <button key={s} type="button" data-drop={s} aria-label={SPOT_LABEL[s]} aria-pressed={spot === s}
            onClick={() => (target.value = s)}
            onContextMenu={(e) => {
              e.preventDefault();
              takeChip(s);
            }}
            class={`grid min-w-24 gap-0.5 rounded-md border px-2 py-1 text-left text-xs transition-colors ${spot === s ? "border-[#e3c47d] text-foreground" : "border-white/10 text-muted-foreground hover:border-white/30"} ${dragging.value === s ? "bg-[#e3c47d]/15" : ""}`}>
            {SPOT_LABEL[s]}
            <span class="font-display text-xl font-semibold tabular-nums text-foreground">{fmt(amounts[s])}</span>
          </button>
        ))}
      </div>
      <div class="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={busy || !total} onClick={clearPending}>Limpar</Button>
        {repeat && (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => place(repeat)}
            title={`Principal ${fmt(repeat.main)}, Perfect Pairs ${fmt(repeat.pairs)}, 21+3 ${fmt(repeat.three)}`}>
            Repetir aposta
          </Button>
        )}
        <Button type="submit" size="sm" disabled={busy || amounts.main < CASINO.minBet} className="font-display text-base tracking-wide">
          Apostar
        </Button>
        <button type="button" disabled={busy || all < CASINO.minBet} onClick={allIn}
          title={`Apostar todas as ${fmt(all)} fichas`}
          class="h-8 rounded-md bg-gradient-to-b from-[#f0d58f] to-[#b8862f] px-3 font-display text-base tracking-wide text-[#1a1408] shadow-[0_3px_0_#6e5420,0_0_14px_rgba(227,196,125,.35)] transition-[transform,box-shadow,filter] hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:outline-none active:translate-y-[2px] active:shadow-none disabled:pointer-events-none disabled:opacity-40">
          All-in
        </button>
        <span class="self-center text-sm tabular-nums text-muted-foreground">
          {total > 0 ? `Apostando ${fmt(total)}, ` : ""}na mão {fmt(chips - total)}
        </span>
      </div>
    </form>
  );
}
