import { describe, expect, it } from "vitest";
import {
  canSplit, dealerHits, handValue, isBlackjack, perfectPairs, twentyOnePlus3,
  type Card, type Rank, type Suit,
} from "../../src/shared/blackjack.ts";

// "7♥" vira { r: "7", s: "♥" }
const c = (text: string): Card => ({ r: text.slice(0, -1) as Rank, s: text.slice(-1) as Suit });
const hand = (...texts: string[]) => texts.map(c);

describe("blackjack", () => {
  it("soma a mão contando o Ás como 1 ou 11", () => {
    expect(handValue(hand("A♠", "K♠"))).toEqual({ total: 21, soft: true });
    expect(handValue(hand("A♠", "A♥", "9♠"))).toEqual({ total: 21, soft: true });
    expect(handValue(hand("A♠", "9♠", "5♠"))).toEqual({ total: 15, soft: false });
    expect(handValue(hand("K♠", "Q♠", "5♠"))).toEqual({ total: 25, soft: false });
  });

  it("só é blackjack fora de mão dividida", () => {
    expect(isBlackjack(hand("A♠", "K♠"), false)).toBe(true);
    expect(isBlackjack(hand("A♠", "K♠"), true)).toBe(false);
  });

  it("divide cartas de mesmo valor, até 4 mãos", () => {
    expect(canSplit(hand("K♠", "Q♠"), 1)).toBe(true);
    expect(canSplit(hand("8♠", "8♥"), 4)).toBe(false);
    expect(canSplit(hand("8♠", "9♠"), 1)).toBe(false);
  });

  it("dealer compra abaixo de 17 e para no 17 mole", () => {
    expect(dealerHits(hand("10♠", "6♠"))).toBe(true);
    expect(dealerHits(hand("A♠", "6♠"))).toBe(false);
  });

  it.each([
    [["7♥", "7♥", "7♥"], "suitedTrips", 100],
    [["5♠", "6♠", "7♠"], "straightFlush", 40],
    [["7♥", "7♠", "7♦"], "trips", 30],
    [["Q♥", "K♠", "A♦"], "straight", 10],
    [["A♥", "2♠", "3♦"], "straight", 10],
    [["K♠", "A♠", "2♠"], "flush", 5],
    [["2♥", "9♥", "K♥"], "flush", 5],
  ])("21+3: %j é %s", ([a, b, up], kind, pays) => {
    expect(twentyOnePlus3(c(a), c(b), c(up))).toEqual({ kind, pays });
  });

  it("21+3 sem mão não paga", () => {
    expect(twentyOnePlus3(c("2♥"), c("9♠"), c("K♦"))).toBeNull();
  });

  it("Perfect Pairs", () => {
    expect(perfectPairs(c("8♥"), c("8♥"))).toEqual({ kind: "perfect", pays: 25 });
    expect(perfectPairs(c("8♥"), c("8♦"))).toEqual({ kind: "colored", pays: 12 });
    expect(perfectPairs(c("8♥"), c("8♠"))).toEqual({ kind: "mixed", pays: 6 });
    expect(perfectPairs(c("8♥"), c("9♥"))).toBeNull();
  });
});
