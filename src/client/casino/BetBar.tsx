import { useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import { CASINO } from "../../shared/blackjack";
import type { RoomClient } from "../room";
import { attempt, fmt, walletOf } from "./Bank";
import { tossChip } from "./motion";

interface Bet { main: number; pairs: number; three: number }
type Spot = keyof Bet;

const SPOTS: [Spot, string, number][] = [
  ["main", "Aposta principal", CASINO.maxBet],
  ["pairs", "Perfect Pairs", CASINO.maxSide],
  ["three", "21+3", CASINO.maxSide],
];

// Cores de ficha de cassino: 5 vermelha, 25 verde, 100 preta, 500 roxa, 1000 laranja. A segunda é a da ficha que voa.
const CHIP: Record<number, string> = {
  5: "bg-[#b8322a] text-white", 25: "bg-[#1f7a4d] text-white", 100: "bg-[#1c1c1c] text-[#e3c47d]", 500: "bg-[#5b2d86] text-white",
  1000: "bg-[#d1701c] text-white text-sm",
};
const CHIP_COLOR: Record<number, string> = { 5: "#b8322a", 25: "#1f7a4d", 100: "#1c1c1c", 500: "#5b2d86", 1000: "#d1701c" };

const EMPTY: Bet = { main: 0, pairs: 0, three: 0 };

/** A última aposta feita neste navegador, para "Repetir aposta". */
function lastBet(): Bet | null {
  try {
    const bet = JSON.parse(localStorage.getItem("casinoLastBet") ?? "null") as Bet | null;
    return bet && bet.main > 0 ? bet : null;
  } catch {
    return null;
  }
}

/** Fichas e os três campos de aposta. As fichas somam no campo escolhido (o principal, de início). */
export function BetBar({ room }: { room: RoomClient }) {
  const [bet, setBet] = useState<Bet>(EMPTY);
  const [spot, setSpot] = useState<Spot>("main");
  const [busy, setBusy] = useState(false);
  const repeat = lastBet();
  const max = (s: Spot) => SPOTS.find(([k]) => k === s)![2];
  const set = (s: Spot, n: number) => setBet((b) => ({ ...b, [s]: Math.max(0, Math.min(max(s), Math.floor(n) || 0)) }));
  // All-in: todas as fichas na principal, mesmo acima do limite da mesa (arredonda para baixo nos 5).
  const all = Math.floor(walletOf(room).chips / 5) * 5;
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
      setBet(EMPTY);
    }
    setBusy(false);
  };
  const total = bet.main + bet.pairs + bet.three;
  return (
    <form class="flex flex-wrap items-end gap-x-5 gap-y-3" onSubmit={(e) => {
      e.preventDefault();
      void place(bet);
    }}>
      <div class="flex gap-1.5" role="group" aria-label="Fichas">
        {CASINO.chips.map((n) => (
          <button key={n} type="button" aria-label={`Ficha de ${n}`} title={`Somar ${n}`} onClick={(e) => {
              set(spot, bet[spot] + n);
              // A ficha voa do botão para o campo escolhido.
              const target = e.currentTarget.form?.querySelector(`[data-spot="${spot}"]`);
              if (target) tossChip(e.currentTarget, target, CHIP_COLOR[n]!);
            }}
            class={`grid size-11 place-items-center rounded-full border-[3px] border-dashed border-white/70 font-display text-base font-semibold shadow-[0_2px_0_#000,inset_0_0_0_2px_rgba(0,0,0,.25)] transition-transform hover:-translate-y-0.5 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:translate-y-0 ${CHIP[n]}`}>
            {n}
          </button>
        ))}
      </div>
      <div class="flex flex-wrap gap-2">
        {SPOTS.map(([s, label, top]) => (
          <label key={s} data-spot={s} class={`grid gap-0.5 rounded-md border px-2 py-1 text-xs transition-colors ${spot === s ? "border-[#e3c47d] text-foreground" : "border-transparent text-muted-foreground"}`}>
            {label}
            <input type="number" inputMode="numeric" min={0} max={top} step={5} aria-label={label} value={bet[s] || ""} placeholder="0"
              onFocus={() => setSpot(s)} onInput={(e) => set(s, Number(e.currentTarget.value))}
              class="w-20 bg-transparent font-display text-xl font-semibold tabular-nums text-foreground outline-none placeholder:text-muted-foreground/60" />
          </label>
        ))}
      </div>
      <div class="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={busy || !total} onClick={() => setBet(EMPTY)}>Limpar</Button>
        {repeat && (
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => place(repeat)}
            title={`Principal ${fmt(repeat.main)}, Perfect Pairs ${fmt(repeat.pairs)}, 21+3 ${fmt(repeat.three)}`}>
            Repetir aposta
          </Button>
        )}
        <Button type="submit" size="sm" disabled={busy || bet.main < CASINO.minBet} className="font-display text-base tracking-wide">
          Apostar
        </Button>
        <button type="button" disabled={busy || all < CASINO.minBet} onClick={allIn}
          title={`Apostar todas as ${fmt(all)} fichas`}
          class="h-8 rounded-md bg-gradient-to-b from-[#f0d58f] to-[#b8862f] px-3 font-display text-base tracking-wide text-[#1a1408] shadow-[0_3px_0_#6e5420,0_0_14px_rgba(227,196,125,.35)] transition-[transform,box-shadow,filter] hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:outline-none active:translate-y-[2px] active:shadow-none disabled:pointer-events-none disabled:opacity-40">
          All-in
        </button>
        {total > 0 && <span class="self-center text-sm tabular-nums text-muted-foreground">Total {fmt(total)}</span>}
      </div>
    </form>
  );
}
