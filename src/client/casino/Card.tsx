import type { Card as CardData, Rank, Suit } from "../../shared/blackjack";

/* O baralho do 3BMP: desenho próprio, gerado aqui. Papel marfim, tinta vermelha e preta, ouro do brasão. */

const RED = new Set<Suit>(["♥", "♦"]);
const INK = { red: "#b3261e", black: "#17171a" };
const GOLD = "#c8a45a";

/** Os naipes num quadrado de 20×20, em traço próprio (não dependem da fonte nem viram emoji). */
const SUIT_PATH: Record<Suit, string> = {
  "♥": "M10 18.5C10 18.5 1 12.6 1 6.6 1 3.6 3.3 1.5 5.9 1.5 7.7 1.5 9.2 2.6 10 4.2 10.8 2.6 12.3 1.5 14.1 1.5 16.7 1.5 19 3.6 19 6.6 19 12.6 10 18.5 10 18.5Z",
  "♦": "M10 .8Q13.6 6 18.2 10 13.6 14 10 19.2 6.4 14 1.8 10 6.4 6 10 .8Z",
  "♠": "M10 1C10 1 1.2 7.6 1.2 12.3 1.2 15 3.2 16.9 5.6 16.9 7.1 16.9 8.4 16.2 9.2 15.1L8 19.2H12L10.8 15.1C11.6 16.2 12.9 16.9 14.4 16.9 16.8 16.9 18.8 15 18.8 12.3 18.8 7.6 10 1 10 1Z",
  "♣": "M10 1.2A4.3 4.3 0 1 0 10 9.8 4.3 4.3 0 1 0 10 1.2ZM5.3 7.4A4.3 4.3 0 1 0 5.3 16 4.3 4.3 0 1 0 5.3 7.4ZM14.7 7.4A4.3 4.3 0 1 0 14.7 16 4.3 4.3 0 1 0 14.7 7.4ZM9.1 11 7.6 19.2H12.4L10.9 11Z",
};

/** Um naipe de `size` unidades centrado em (x, y); `flip` vira de cabeça para baixo (metade de baixo da carta). */
function Pip({ s, x, y, size, flip }: { s: Suit; x: number; y: number; size: number; flip?: boolean }) {
  const k = size / 20;
  return <path d={SUIT_PATH[s]} transform={`translate(${x} ${y})${flip ? " rotate(180)" : ""} scale(${k}) translate(-10 -10)`} />;
}

// Posições dos naipes de 2 a 10, no desenho de 100×140. Colunas em 36, 50 e 64.
const L = 36, M = 50, R = 64;
const PIPS: Partial<Record<Rank, [number, number][]>> = {
  "2": [[M, 30], [M, 110]],
  "3": [[M, 30], [M, 70], [M, 110]],
  "4": [[L, 30], [R, 30], [L, 110], [R, 110]],
  "5": [[L, 30], [R, 30], [M, 70], [L, 110], [R, 110]],
  "6": [[L, 30], [R, 30], [L, 70], [R, 70], [L, 110], [R, 110]],
  "7": [[L, 30], [R, 30], [M, 50], [L, 70], [R, 70], [L, 110], [R, 110]],
  "8": [[L, 30], [R, 30], [M, 50], [L, 70], [R, 70], [M, 90], [L, 110], [R, 110]],
  "9": [[L, 30], [R, 30], [L, 57], [R, 57], [M, 70], [L, 83], [R, 83], [L, 110], [R, 110]],
  "10": [[L, 30], [R, 30], [M, 43], [L, 57], [R, 57], [L, 83], [R, 83], [M, 97], [L, 110], [R, 110]],
};

/** Enfeite de cada figura, no alto do painel: coroa de três pontas (K), tiara de arcos (Q), pluma (J). */
const MOTIF: Record<"J" | "Q" | "K", string> = {
  K: "M38 37 L38 27 L44 32 L50 24 L56 32 L62 27 L62 37 Z",
  Q: "M38 37 Q41 27 44 33 Q47 25 50 31 Q53 25 56 33 Q59 27 62 37 Z",
  J: "M50 23 Q57 29 53 37 L47 37 Q43 29 50 23 Z",
};

/** Índice do canto: valor grande e o naipe embaixo, legíveis mesmo com a carta quase coberta. */
function Index({ card, flip }: { card: CardData; flip?: boolean }) {
  return (
    <g transform={flip ? "rotate(180 50 70)" : undefined}>
      <text x="13" y="27" text-anchor="middle" font-size={card.r === "10" ? 25 : 28} font-weight="600"
        letter-spacing={card.r === "10" ? -1.5 : 0} class="font-display">{card.r}</text>
      <Pip s={card.s} x={13} y={39} size={15} />
    </g>
  );
}

/** Centro das figuras: painel com moldura de ouro, a letra e o enfeite espelhados, o naipe no meio. */
function Court({ card, ink }: { card: CardData & { r: "J" | "Q" | "K" }; ink: string }) {
  const half = (
    <>
      <path d={MOTIF[card.r]} fill={GOLD} stroke={ink} stroke-width="1.2" stroke-linejoin="round" />
      <text x="50" y="64" text-anchor="middle" font-size="30" font-weight="600" class="font-display">{card.r}</text>
    </>
  );
  return (
    <>
      <rect x="27" y="18" width="46" height="104" rx="5" fill={RED.has(card.s) ? "#f5e3da" : "#e9e5dc"} stroke={GOLD} stroke-width="2" />
      <rect x="30.5" y="21.5" width="39" height="97" rx="3" fill="none" stroke={ink} stroke-opacity=".35" />
      {half}
      <g transform="rotate(180 50 70)">{half}</g>
      <line x1="31" y1="70" x2="69" y2="70" stroke={GOLD} stroke-width="1.5" />
      <circle cx="50" cy="70" r="9" fill="#f7f2e6" stroke={GOLD} stroke-width="1.5" />
      <Pip s={card.s} x={50} y={70} size={11} />
    </>
  );
}

/** A frente da carta, em SVG. */
function Face({ card }: { card: CardData }) {
  const ink = RED.has(card.s) ? INK.red : INK.black;
  const court = card.r === "J" || card.r === "Q" || card.r === "K";
  return (
    <svg viewBox="0 0 100 140" class="block size-full" fill={ink}>
      <rect x="1" y="1" width="98" height="138" rx="9" fill="#f7f2e6" stroke="#d8cfbc" stroke-width="2" />
      <Index card={card} />
      <Index card={card} flip />
      {court ? <Court card={card as CardData & { r: "J" | "Q" | "K" }} ink={ink} />
        : card.r === "A" ? (
          <>
            <circle cx="50" cy="70" r="27" fill="none" stroke={GOLD} stroke-width="2" />
            <circle cx="50" cy="70" r="31" fill="none" stroke={GOLD} stroke-width=".8" stroke-dasharray="2 3" />
            <Pip s={card.s} x={50} y={70} size={34} />
          </>
        ) : PIPS[card.r]!.map(([x, y]) => <Pip key={`${x}-${y}`} s={card.s} x={x} y={y} size={17} flip={y > 70} />)}
    </svg>
  );
}

const SIZE = { md: "h-[100px] w-[72px]", lg: "h-[118px] w-[84px]" } as const;

/** O brilho holográfico segue o ponteiro: só variáveis CSS, sem refazer a carta. Desligado no toque pelo CSS. */
function tilt(e: PointerEvent) {
  if (e.pointerType !== "mouse") return;
  const el = e.currentTarget as HTMLElement;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width - 0.5;
  const y = (e.clientY - r.top) / r.height - 0.5;
  el.style.setProperty("--tilt-x", `${(-y * 18).toFixed(1)}deg`);
  el.style.setProperty("--tilt-y", `${(x * 22).toFixed(1)}deg`);
  el.style.setProperty("--sheen", `${(x * 70).toFixed(0)}%`);
}

/** O mouse saiu: a carta volta reta. */
function untilt(e: PointerEvent) {
  const el = e.currentTarget as HTMLElement;
  for (const v of ["--tilt-x", "--tilt-y", "--sheen"]) el.style.removeProperty(v);
}

/**
 * Uma carta com as duas faces: `null` é a carta virada do dealer, que mostra o verso com o brasão.
 * Quando a carta é revelada, a animação gira `.card-inner` (veja motion.ts).
 */
export function Card({ card, size = "md" }: { card: CardData | null; size?: keyof typeof SIZE }) {
  return (
    <span class={`card relative inline-block shrink-0 align-top ${SIZE[size]}`} onPointerMove={tilt} onPointerLeave={untilt}>
      {/* O texto da carta, para leitores de tela (e para a e2e achar "10♥"). */}
      <span class="sr-only">{card ? `${card.r}${card.s}` : "Carta virada"}</span>
      <span aria-hidden class="card-tilt block size-full">
        <span class={`card-inner relative block size-full ${card ? "" : "is-down"}`}>
          <span class="card-face absolute inset-0 overflow-hidden rounded-[8px] shadow-[0_3px_8px_rgba(0,0,0,.5)]">
            {card && <Face card={card} />}
            <span class="card-sheen" />
          </span>
          <span class="card-back absolute inset-0 grid place-items-center overflow-hidden rounded-[8px]">
            <img src="/crest.webp" alt="" decoding="async" draggable={false} class="w-[56%] rounded-[4px] shadow-[0_0_0_1.5px_#c8a45a,0_2px_4px_rgba(0,0,0,.5)]" />
          </span>
        </span>
      </span>
    </span>
  );
}
