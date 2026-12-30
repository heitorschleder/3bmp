// Sapato do Cassino: as cartas embaralhadas e a posição da próxima.
import { CASINO, type Card, type Rank, type Suit } from "../../shared/blackjack";

export interface Shoe { cards: Card[]; next: number; cutAt: number }

const RANKS: Rank[] = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
const SUITS: Suit[] = ["♠", "♥", "♦", "♣"];

// Inteiro em [0, n). Rejeita o topo da faixa de 32 bits para o resto não favorecer os primeiros.
function cryptoRand(n: number): number {
  const limit = 2 ** 32 - (2 ** 32 % n);
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return buf[0]! % n;
}

export function newShoe(rand: (n: number) => number = cryptoRand): Shoe {
  const cards: Card[] = [];
  for (let deck = 0; deck < CASINO.decks; deck++) {
    for (const s of SUITS) for (const r of RANKS) cards.push({ r, s });
  }
  // Fisher–Yates.
  for (let i = cards.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return { cards, next: 0, cutAt: Math.floor(cards.length * CASINO.cut) };
}

// Só para testes (env CASINO_SHOE): "A♠,10♥,K♦", na ordem de saída.
export function riggedShoe(spec: string): Shoe {
  const cards = spec.split(",").map((entry): Card => {
    const text = entry.trim();
    const r = text.slice(0, -1) as Rank;
    const s = text.slice(-1) as Suit;
    if (!RANKS.includes(r) || !SUITS.includes(s)) throw new Error(`Carta inválida no sapato: "${entry}"`);
    return { r, s };
  });
  return { cards, next: 0, cutAt: cards.length };
}

export function draw(shoe: Shoe): Card {
  // Só o viciado chega ao fim; o normal é trocado depois do corte.
  if (shoe.next >= shoe.cards.length) Object.assign(shoe, newShoe());
  return shoe.cards[shoe.next++]!;
}

export const pastCut = (shoe: Shoe) => shoe.next >= shoe.cutAt;
