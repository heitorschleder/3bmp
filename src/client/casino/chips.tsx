// Fichas: as cores por valor, a pilha que aparece na mesa e a aposta que está sendo montada.
import { signal } from "@preact/signals";
import { CASINO } from "../../shared/blackjack";
import { fmt } from "./Bank";

export type Spot = "main" | "pairs" | "three";

/** Cor de cada ficha, como num cassino: 1 branca, 5 vermelha, 25 verde, 50 azul, 100 preta, 500 roxa, 1000 laranja. */
export const CHIP_COLOR: Record<number, string> = {
  1: "#e9e4d8", 5: "#b8322a", 25: "#1f7a4d", 50: "#2456a6", 100: "#1c1c1c", 500: "#5b2d86", 1000: "#d1701c",
};
const CHIP_TEXT: Record<number, string> = { 1: "#1a1408", 5: "#fff", 25: "#fff", 50: "#fff", 100: "#e3c47d", 500: "#fff", 1000: "#fff" };

const DESC = [...CASINO.chips].sort((a, b) => b - a);

export const SPOT_MAX: Record<Spot, number> = { main: CASINO.maxBet, pairs: CASINO.maxSide, three: CASINO.maxSide };
export const SPOT_LABEL: Record<Spot, string> = { main: "Aposta principal", pairs: "Perfect Pairs", three: "21+3" };

/** As fichas de um valor apostado, das maiores para as menores, como o dealer arruma na mesa. */
export function chipsOf(amount: number): number[] {
  const out: number[] = [];
  let left = amount;
  for (const d of DESC) {
    while (left >= d) {
      out.push(d);
      left -= d;
    }
  }
  return out;
}

/**
 * As fichas da banca, por valor. Como o caixa troca: cada valor deixa uma ficha dele em trocados,
 * então quem tem 1.000 recebe 500, 4×100, 50, 25, 4×5 e 5×1 (e não uma ficha só de 1.000).
 */
export function rackOf(chips: number): Record<number, number> {
  const rack: Record<number, number> = {};
  let left = Math.max(0, chips);
  DESC.forEach((d, i) => {
    const last = i === DESC.length - 1;
    const n = last ? Math.floor(left / d) : Math.max(0, Math.floor((left - d) / d));
    rack[d] = n;
    left -= n * d;
  });
  return rack;
}

/** A aposta que está sendo montada, ficha a ficha, e o campo para onde vão as fichas clicadas. */
export const pending = signal<Record<Spot, number[]>>({ main: [], pairs: [], three: [] });
export const target = signal<Spot>("main");
/** Uma ficha está sendo arrastada: os campos da mesa se acendem. */
export const dragging = signal<Spot | "none" | null>(null);

export const sum = (chips: number[]) => chips.reduce((a, b) => a + b, 0);

export function clearPending() {
  pending.value = { main: [], pairs: [], three: [] };
}

/** Põe uma ficha no campo. Devolve o erro, se passar do limite. */
export function addChip(spot: Spot, value: number): string | null {
  const now = pending.value;
  if (sum(now[spot]) + value > SPOT_MAX[spot]) {
    return spot === "main" ? `Aposta até ${fmt(CASINO.maxBet)} (ou All-in)` : `Aposta lateral até ${fmt(CASINO.maxSide)}`;
  }
  pending.value = { ...now, [spot]: [...now[spot], value] };
  return null;
}

/** Tira a última ficha posta no campo. */
export function takeChip(spot: Spot) {
  const now = pending.value;
  if (now[spot].length) pending.value = { ...now, [spot]: now[spot].slice(0, -1) };
}

/** Um disco de ficha, com a borda tracejada das fichas de verdade. */
export function Disc({ value, size, class: extra = "", style }: { value: number; size: number; class?: string; style?: Record<string, string> }) {
  return (
    <span aria-hidden class={`block rounded-full border-[3px] border-dashed border-white/75 shadow-[0_2px_0_rgba(0,0,0,.7),inset_0_0_0_2px_rgba(0,0,0,.25)] ${extra}`}
      style={{ width: `${size}px`, height: `${size}px`, background: CHIP_COLOR[value], ...(value === 1 ? { borderColor: "#2456a6" } : {}), ...style }} />
  );
}

/** Pilha de fichas na mesa: cada ficha com a cor e o valor dela, a maior embaixo, e o total na etiqueta. */
export function ChipStack({ amount, chips, size = 34, label }: { amount?: number; chips?: number[]; size?: number; label?: string }) {
  const list = (chips ? [...chips].sort((a, b) => b - a) : chipsOf(amount ?? 0)).slice(0, 12);
  const step = Math.max(3, Math.round(size / 9));
  const top = list.at(-1);
  return (
    <span class="flex flex-col items-center gap-0.5">
      <span class="relative block" style={{ width: `${size}px`, height: `${size + (list.length - 1) * step}px` }}>
        {list.map((v, i) => (
          <Disc key={i} value={v} size={size} class="absolute left-0" style={{ bottom: `${i * step}px` }} />
        ))}
        {top !== undefined && (
          <span class="absolute left-0 grid place-items-center font-display font-semibold leading-none tabular-nums"
            style={{ width: `${size}px`, height: `${size}px`, bottom: `${(list.length - 1) * step}px`, color: CHIP_TEXT[top], fontSize: `${Math.round(size / 2.9)}px` }}>
            {top >= 1000 ? `${top / 1000}k` : top}
          </span>
        )}
      </span>
      {label && <span class="whitespace-nowrap rounded-full bg-black/55 px-1.5 text-[11px] leading-4 text-white/85">{label}</span>}
    </span>
  );
}
