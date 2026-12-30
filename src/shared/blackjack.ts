// Regras puras do blackjack do Cassino: sem estado, sem sorteio e sem dependências.

export type Suit = "♠" | "♥" | "♦" | "♣";
export type Rank = "A" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "J" | "Q" | "K";
export interface Card { r: Rank; s: Suit }

export const CASINO = {
  decks: 8, cut: 0.75, seats: 7, start: 1000, loan: 1000, minBet: 10, maxBet: 2000, maxSide: 250,
  chips: [1, 5, 25, 50, 100, 500, 1000], betMs: 15_000, turnMs: 20_000, dealerMs: 900, awayMs: 5 * 60_000, maxIdle: 2, maxHands: 4,
} as const;

// Ás vale 1 aqui; o 11 é decidido em handValue. Figuras valem 10.
const points = (r: Rank) => (r === "A" ? 1 : r === "J" || r === "Q" || r === "K" ? 10 : Number(r));

export function handValue(cards: Card[]): { total: number; soft: boolean } {
  const low = cards.reduce((sum, card) => sum + points(card.r), 0);
  // Só um Ás pode valer 11 sem estourar.
  const soft = low <= 11 && cards.some((card) => card.r === "A");
  return { total: soft ? low + 10 : low, soft };
}

export function isBlackjack(cards: Card[], fromSplit: boolean): boolean {
  return !fromSplit && cards.length === 2 && handValue(cards).total === 21;
}

export function canSplit(cards: Card[], hands: number): boolean {
  return hands < CASINO.maxHands && cards.length === 2 && points(cards[0]!.r) === points(cards[1]!.r);
}

// S17: para em todo 17, inclusive o mole.
export function dealerHits(cards: Card[]): boolean {
  return handValue(cards).total < 17;
}

export type ThreeKind = "suitedTrips" | "straightFlush" | "trips" | "straight" | "flush";

const THREE_PAYS: Record<ThreeKind, number> = { suitedTrips: 100, straightFlush: 40, trips: 30, straight: 10, flush: 5 };
const ORDER: Rank[] = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

function isStraight(cards: Card[]): boolean {
  const spots = cards.map((card) => ORDER.indexOf(card.r)).sort((x, y) => x - y);
  // O Ás vale na ponta baixa (A-2-3) ou na alta (Q-K-A), sem dar a volta (K-A-2).
  if (spots.join() === "0,11,12") return true;
  return spots.every((spot, i) => spot === spots[0]! + i);
}

export function twentyOnePlus3(a: Card, b: Card, up: Card): { kind: ThreeKind; pays: number } | null {
  const cards = [a, b, up];
  const flush = cards.every((card) => card.s === a.s);
  const trips = cards.every((card) => card.r === a.r);
  const straight = isStraight(cards);
  const kind: ThreeKind | null =
    trips && flush ? "suitedTrips"
    : straight && flush ? "straightFlush"
    : trips ? "trips"
    : straight ? "straight"
    : flush ? "flush"
    : null;
  return kind && { kind, pays: THREE_PAYS[kind] };
}

export type PairKind = "perfect" | "colored" | "mixed";

const PAIR_PAYS: Record<PairKind, number> = { perfect: 25, colored: 12, mixed: 6 };
const isRed = (s: Suit) => s === "♥" || s === "♦";

export function perfectPairs(a: Card, b: Card): { kind: PairKind; pays: number } | null {
  // Par é o mesmo símbolo: K e Q não contam, mesmo valendo 10.
  if (a.r !== b.r) return null;
  const kind: PairKind = a.s === b.s ? "perfect" : isRed(a.s) === isRed(b.s) ? "colored" : "mixed";
  return { kind, pays: PAIR_PAYS[kind] };
}

export const PAIR_LABEL: Record<PairKind, string> = {
  perfect: "Par perfeito",
  colored: "Par da mesma cor",
  mixed: "Par misto",
};

export const THREE_LABEL: Record<ThreeKind, string> = {
  suitedTrips: "Trinca do mesmo naipe",
  straightFlush: "Sequência do mesmo naipe",
  trips: "Trinca",
  straight: "Sequência",
  flush: "Mesmo naipe",
};
