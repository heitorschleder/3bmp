import type { Card as CardData } from "../../shared/blackjack";

const RED = new Set(["♥", "♦"]);

/**
 * Carta provisória, só com texto: a Tarefa 9 troca pelo desenho em SVG.
 * `null` é a carta virada do dealer, que mostra o verso.
 */
export function Card({ card }: { card: CardData | null }) {
  if (!card) {
    return (
      <span role="img" aria-label="Carta virada"
        class="inline-block h-14 w-10 shrink-0 rounded-[5px] border border-[#c8a45a]/60 bg-[repeating-linear-gradient(45deg,#5a1414_0_4px,#3d0d0d_4px_8px)] shadow-md" />
    );
  }
  return (
    <span class={`inline-flex h-14 w-10 shrink-0 flex-col justify-between rounded-[5px] bg-[#f6f2e8] px-1 py-0.5 font-display text-lg leading-none shadow-md ${RED.has(card.s) ? "text-[#b3261e]" : "text-[#161616]"}`}>
      <span>{card.r}{card.s}</span>
      <span aria-hidden class="self-end text-xl">{card.s}</span>
    </span>
  );
}
