import { describe, expect, it, vi } from "vitest";
import { CASINO, type Card } from "../../src/shared/blackjack";
import { draw, newShoe, pastCut, riggedShoe } from "../../src/worker/casino/shoe";

const name = (c: Card) => `${c.r}${c.s}`;

// Gerador congruente simples: mesma semente, mesma sequência.
function fixedRand(seed = 1) {
  return (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
}

describe("newShoe", () => {
  it("tem 416 cartas, cada uma 8 vezes, e começa do início", () => {
    const shoe = newShoe();
    expect(shoe.cards).toHaveLength(416);
    expect(shoe.next).toBe(0);
    const counts = new Map<string, number>();
    for (const card of shoe.cards) counts.set(name(card), (counts.get(name(card)) ?? 0) + 1);
    expect(counts.size).toBe(52);
    expect([...counts.values()].every((n) => n === CASINO.decks)).toBe(true);
  });

  it("corta em 312", () => {
    expect(newShoe().cutAt).toBe(312);
  });

  it("com rand fixo a ordem é determinística", () => {
    expect(newShoe(fixedRand(7)).cards).toEqual(newShoe(fixedRand(7)).cards);
    expect(newShoe(fixedRand(7)).cards).not.toEqual(newShoe(fixedRand(8)).cards);
  });

  it("embaralha por Fisher–Yates, pedindo um índice em [0, i] a cada passo", () => {
    const asked: number[] = [];
    newShoe((n) => (asked.push(n), n - 1));
    expect(asked).toEqual(Array.from({ length: 415 }, (_, i) => 416 - i));
  });

  it("o rand padrão descarta valores que dariam viés", () => {
    // 2^32 % 416 = 256: os 256 valores do topo têm de ser sorteados de novo.
    const values = [0xffffffff, 2 ** 32 - 256];
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      (array as Uint32Array)[0] = values.shift() ?? 0;
      return array;
    });
    try {
      newShoe();
      // 415 sorteios mais os 2 rejeitados.
      expect(spy).toHaveBeenCalledTimes(417);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("draw e pastCut", () => {
  it("saca em ordem e avança", () => {
    const shoe = newShoe(fixedRand());
    expect(draw(shoe)).toEqual(shoe.cards[0]);
    expect(draw(shoe)).toEqual(shoe.cards[1]);
    expect(shoe.next).toBe(2);
  });

  it("passa do corte na carta 312", () => {
    const shoe = newShoe();
    for (let i = 0; i < 311; i++) draw(shoe);
    expect(pastCut(shoe)).toBe(false);
    draw(shoe);
    expect(pastCut(shoe)).toBe(true);
  });
});

describe("riggedShoe", () => {
  it("devolve as cartas na ordem pedida", () => {
    const shoe = riggedShoe("A♠,K♥");
    expect(draw(shoe)).toEqual({ r: "A", s: "♠" });
    expect(draw(shoe)).toEqual({ r: "K", s: "♥" });
  });

  it("só passa do corte quando as cartas viciadas acabam", () => {
    const shoe = riggedShoe("A♠, 10♥, K♦");
    draw(shoe);
    draw(shoe);
    expect(pastCut(shoe)).toBe(false);
    expect(draw(shoe)).toEqual({ r: "K", s: "♦" });
    expect(pastCut(shoe)).toBe(true);
  });

  it("ao acabar, recomeça um sapato normal", () => {
    const shoe = riggedShoe("A♠");
    draw(shoe);
    const card = draw(shoe);
    expect(shoe.cards).toHaveLength(416);
    expect(card).toEqual(shoe.cards[0]);
    expect(shoe.next).toBe(1);
    expect(shoe.cutAt).toBe(312);
  });

  it.each(["", "A♠,", "1♠", "11♥", "AS", "♠A", "A♠K♥"])("recusa %j", (spec) => {
    expect(() => riggedShoe(spec)).toThrow(/Carta inválida/);
  });
});
