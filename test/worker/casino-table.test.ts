import { describe, expect, it } from "vitest";
import { CASINO } from "../../src/shared/blackjack";
import { riggedShoe } from "../../src/worker/casino/shoe";
import { type Bank, Table } from "../../src/worker/casino/table";

// Banco falso: guarda o saldo de cada conta a partir de zero e cada crédito feito.
function fakeBank(refuse = false) {
  const delta = new Map<string, number>();
  const credits: { account: string; n: number; win?: number }[] = [];
  const bank: Bank = {
    debit(account, n) {
      if (refuse) throw new Error("Fichas insuficientes. Peça um empréstimo.");
      delta.set(account, (delta.get(account) ?? 0) - n);
    },
    credit(account, n, win) {
      delta.set(account, (delta.get(account) ?? 0) + n);
      credits.push({ account, n, ...(win === undefined ? {} : { win }) });
    },
  };
  return { bank, credits, of: (account: string) => delta.get(account) ?? 0 };
}

// Mesa com sapato viciado. Ordem de saída: jogadores, carta aberta, jogadores, carta virada, depois as compras.
// Dealer sem pausa entre as cartas (dealerMs 0): os testes de regra veem a rodada paga na hora.
const rigged = (spec: string) => new Table(() => riggedShoe(spec), CASINO.turnMs, 0);

function solo(spec: string, main = 100, pairs = 0, three = 0) {
  const table = rigged(spec);
  const b = fakeBank();
  table.sit("ana", 0);
  table.bet(b.bank, "ana", main, pairs, three, 0);
  return { table, ...b };
}

describe("jogadas básicas", () => {
  it("para em 20 e perde para o 21 do dealer", () => {
    const { table, bank, of } = solo("10♠,9♥,Q♦,7♣,5♥");
    expect(table.view().phase).toBe("playing");
    expect(table.view().turn).toEqual({ seat: 0, hand: 0 });
    table.act(bank, "ana", "stand", 1000);
    const view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.dealer.cards).toEqual([{ r: "9", s: "♥" }, { r: "7", s: "♣" }, { r: "5", s: "♥" }]);
    expect(view.dealer.total).toBe(21);
    expect(view.seats[0]!.hands[0]).toMatchObject({ result: "lose", paid: 0, done: true });
    expect(of("ana")).toBe(-100);
  });

  it("blackjack paga 250 e o dealer não compra", () => {
    const { table, credits, of } = solo("A♠,9♥,K♦,7♣,5♥");
    const view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.dealer.cards).toHaveLength(2);
    expect(view.seats[0]!.hands[0]).toMatchObject({ result: "blackjack", paid: 250 });
    expect(credits).toEqual([{ account: "ana", n: 250, win: 150 }]);
    expect(of("ana")).toBe(150);
  });

  it("empate devolve a aposta", () => {
    const { table, bank, credits, of } = solo("10♠,10♥,Q♦,K♣");
    table.act(bank, "ana", "stand", 1000);
    expect(table.view().seats[0]!.hands[0]).toMatchObject({ result: "push", paid: 100 });
    expect(credits).toEqual([{ account: "ana", n: 100 }]);
    expect(of("ana")).toBe(0);
  });

  it("dobrar debita mais 100 e recebe só uma carta", () => {
    const { table, bank, of } = solo("5♠,9♥,6♦,7♣,10♥,2♣");
    table.act(bank, "ana", "double", 1000);
    expect(of("ana")).toBe(-200 + 400);
    const hand = table.view().seats[0]!.hands[0]!;
    expect(hand).toMatchObject({ bet: 200, doubled: true, done: true, result: "win", paid: 400 });
    expect(hand.cards).toHaveLength(3);
    expect(table.view().dealer.total).toBe(18);
  });

  it("dobrar só com duas cartas", () => {
    const { table, bank } = solo("2♠,9♥,3♦,7♣,2♥,10♣");
    table.act(bank, "ana", "hit", 1000);
    expect(() => table.act(bank, "ana", "double", 1000)).toThrow("Não dá para dobrar");
  });

  it("dividir 8,8 gera duas mãos jogadas em sequência", () => {
    const { table, bank, of } = solo("8♠,9♥,8♦,7♣,3♥,2♣,10♦");
    table.act(bank, "ana", "split", 1000);
    const hands = table.view().seats[0]!.hands;
    expect(hands.map((h) => h.cards.map((c) => c.r))).toEqual([["8", "3"], ["8", "2"]]);
    expect(table.view().turn).toEqual({ seat: 0, hand: 0 });
    expect(table.view().seats[0]!.active).toBe(0);
    table.act(bank, "ana", "stand", 2000);
    expect(table.view().turn).toEqual({ seat: 0, hand: 1 });
    table.act(bank, "ana", "stand", 3000);
    // O dealer 16 compra 10 e estoura: as duas mãos ganham.
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]!.hands.map((h) => h.result)).toEqual(["win", "win"]);
    expect(of("ana")).toBe(-200 + 400);
  });

  it("ases divididos recebem uma carta cada, e Ás com 10 paga 1:1", () => {
    const { table, bank, of } = solo("A♠,9♥,A♦,7♣,K♥,5♣,2♦");
    table.act(bank, "ana", "split", 1000);
    const view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.seats[0]!.hands.map((h) => h.cards.length)).toEqual([2, 2]);
    expect(view.seats[0]!.hands[0]).toMatchObject({ result: "win", paid: 200 });
    expect(view.seats[0]!.hands[1]).toMatchObject({ result: "lose", paid: 0 });
    expect(view.dealer.total).toBe(18);
    expect(of("ana")).toBe(0);
  });

  it("com 4 mãos, dividir é recusado", () => {
    const { table, bank, of } = solo("8♠,9♥,8♦,7♣,8♥,8♣,8♠,8♦,8♥,8♣,2♠,2♥");
    table.act(bank, "ana", "split", 1000);
    table.act(bank, "ana", "split", 1000);
    table.act(bank, "ana", "split", 1000);
    expect(table.view().seats[0]!.hands).toHaveLength(CASINO.maxHands);
    expect(of("ana")).toBe(-400);
    expect(() => table.act(bank, "ana", "split", 1000)).toThrow("Não dá para dividir");
    expect(of("ana")).toBe(-400);
  });

  it("estourar encerra a mão e o dealer não compra se todos estouraram", () => {
    const { table, bank, of } = solo("10♠,9♥,6♦,6♣,K♥,5♣");
    table.act(bank, "ana", "hit", 1000);
    const view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.dealer.cards).toHaveLength(2);
    expect(view.seats[0]!.hands[0]).toMatchObject({ result: "bust", paid: 0 });
    expect(of("ana")).toBe(-100);
  });

  it("chegar a 21 encerra a mão sozinho", () => {
    const { table, bank } = solo("5♠,9♥,6♦,8♣,K♥,2♣");
    table.act(bank, "ana", "hit", 1000);
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]!.hands[0]!.result).toBe("win");
  });
});

describe("seguro e peek", () => {
  it("com Ás à mostra, o seguro de 50 rende 150 se o dealer tiver blackjack", () => {
    const { table, bank, credits, of } = solo("10♠,A♥,Q♦,K♣");
    expect(table.view().phase).toBe("insurance");
    expect(table.view().deadline).toBe(CASINO.turnMs);
    table.insurance(bank, "ana", true, 1000);
    const view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.dealer.cards[1]).toEqual({ r: "K", s: "♣" });
    expect(view.seats[0]!.insurance).toBe(50);
    expect(view.seats[0]!.hands[0]!.result).toBe("lose");
    expect(credits).toEqual([{ account: "ana", n: 150 }]);
    expect(of("ana")).toBe(0);
  });

  it("sem blackjack do dealer o seguro é perdido e o jogo segue", () => {
    const { table, bank, of } = solo("10♠,A♥,Q♦,6♣,4♥");
    table.insurance(bank, "ana", true, 1000);
    expect(table.view().phase).toBe("playing");
    expect(table.view().dealer.cards[1]).toBeNull();
    table.act(bank, "ana", "stand", 2000);
    // Dealer 17 mole para; 20 ganha.
    expect(table.view().seats[0]!.hands[0]!.result).toBe("win");
    expect(of("ana")).toBe(-150 + 200);
  });

  it("quem não decide no prazo fica sem seguro", () => {
    const { table, bank, of } = solo("10♠,A♥,Q♦,6♣,4♥");
    table.tick(bank, CASINO.turnMs - 1);
    expect(table.view().phase).toBe("insurance");
    table.tick(bank, CASINO.turnMs);
    expect(table.view().phase).toBe("playing");
    expect(table.view().seats[0]!.insurance).toBe(0);
    expect(of("ana")).toBe(-100);
  });

  it("com 10 à mostra, o peek encerra a rodada no blackjack do dealer; blackjack do jogador empata", () => {
    const table = rigged("10♠,A♣,K♥,A♥,9♠,A♦");
    const { bank, of } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 1);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.bet(bank, "beto", 100, 0, 0, 0);
    // ana: 10,A (blackjack); beto: A,9; dealer: K à mostra e A virado.
    const view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.seats[0]!.hands[0]!.result).toBe("push");
    expect(view.seats[1]!.hands[0]!.result).toBe("lose");
    expect(of("ana")).toBe(0);
    expect(of("beto")).toBe(-100);
  });
});

describe("laterais", () => {
  it("Perfect Pairs 8♥8♥ com 10 rende 260 logo na distribuição", () => {
    const { table, credits, of } = solo("8♥,10♠,8♥,7♣", 100, 10, 0);
    expect(table.view().phase).toBe("playing");
    expect(credits).toEqual([{ account: "ana", n: 260 }]);
    expect(table.view().seats[0]!.side).toEqual({ pairs: "perfect", paid: 260 });
    expect(of("ana")).toBe(-110 + 260);
  });

  it("21+3 paga conforme a tabela", () => {
    const { table, credits } = solo("7♥,8♥,9♥,K♣", 100, 0, 10);
    expect(credits).toEqual([{ account: "ana", n: 410 }]);
    expect(table.view().seats[0]!.side).toEqual({ three: "straightFlush", paid: 410 });
  });

  it("lateral perdida fica com a banca", () => {
    const { table, credits, of } = solo("7♥,8♠,2♣,K♣", 100, 20, 20);
    expect(credits).toEqual([]);
    expect(table.view().seats[0]!.side).toEqual({ paid: 0 });
    expect(of("ana")).toBe(-140);
  });
});

describe("o que o cliente vê", () => {
  it("a carta virada é null até o dealer jogar, e o total só conta a aberta", () => {
    const { table, bank } = solo("10♠,9♥,Q♦,7♣,5♥");
    expect(table.view().dealer.cards).toEqual([{ r: "9", s: "♥" }, null]);
    expect(table.view().dealer.total).toBe(9);
    expect(JSON.stringify(table.view())).not.toContain("♣");
    table.act(bank, "ana", "stand", 1000);
    expect(table.view().dealer.cards[1]).toEqual({ r: "7", s: "♣" });
  });

  it("mesa vazia", () => {
    const view = new Table(() => riggedShoe("A♠")).view();
    expect(view).toEqual({ phase: "idle", seats: Array(CASINO.seats).fill(null), dealer: { cards: [], total: null },
      turn: null, deadline: null, shuffled: false, round: 0 });
  });
});

describe("prazos", () => {
  it("tick depois de 20 s para a mão e passa a vez", () => {
    const table = rigged("10♠,10♥,9♦,9♣,7♥,8♣,5♠");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 3);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.bet(bank, "beto", 100, 0, 0, 0);
    expect(table.view().turn).toEqual({ seat: 0, hand: 0 });
    expect(table.wake()).toBe(CASINO.turnMs);
    table.tick(bank, CASINO.turnMs - 1);
    expect(table.view().turn).toEqual({ seat: 0, hand: 0 });
    table.tick(bank, CASINO.turnMs);
    expect(table.view().seats[0]!.hands[0]!.done).toBe(true);
    expect(table.view().seats[0]!.hands[0]!.cards).toHaveLength(2);
    expect(table.view().turn).toEqual({ seat: 3, hand: 0 });
    expect(table.wake()).toBe(2 * CASINO.turnMs);
  });

  it("duas vezes seguidas perdidas levantam a pessoa no fim da rodada", () => {
    const table = rigged("10♠,10♥,9♦,9♣,10♠,10♥,9♦,9♣");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.tick(bank, CASINO.turnMs);
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]).not.toBeNull();
    table.bet(bank, "ana", 100, 0, 0, 100_000);
    table.tick(bank, 100_000 + CASINO.turnMs);
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]).toBeNull();
  });

  it("a ausência conta uma vez por rodada, mesmo com mãos divididas", () => {
    const table = rigged("8♠,9♥,8♦,7♣,3♥,2♣,10♦,10♠,10♥,9♦,9♣");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.act(bank, "ana", "split", 1000);
    table.tick(bank, 1000 + CASINO.turnMs);
    expect(table.view().turn).toEqual({ seat: 0, hand: 1 });
    table.tick(bank, 1000 + 2 * CASINO.turnMs);
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]).not.toBeNull();
    table.bet(bank, "ana", 100, 0, 0, 100_000);
    table.tick(bank, 100_000 + CASINO.turnMs);
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]).toBeNull();
  });

  it("o recorde só vem do pagamento da rodada", () => {
    const { table, bank, credits } = solo("8♥,10♠,8♥,7♣,2♦", 100, 10, 0);
    table.act(bank, "ana", "stand", 1000);
    // Lateral 260 na distribuição, sem recorde; 16 contra 19 perde, sem crédito no pagamento.
    expect(credits).toEqual([{ account: "ana", n: 260 }]);
  });

  it("agir zera a contagem de vezes perdidas", () => {
    const table = rigged("10♠,10♥,9♦,9♣,10♠,10♥,9♦,9♣,10♠,10♥,9♦,9♣");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.tick(bank, CASINO.turnMs);
    table.bet(bank, "ana", 100, 0, 0, 100_000);
    table.act(bank, "ana", "stand", 100_001);
    table.bet(bank, "ana", 100, 0, 0, 200_000);
    table.tick(bank, 200_000 + CASINO.turnMs);
    expect(table.view().seats[0]).not.toBeNull();
  });

  it("as apostas fecham sozinhas aos 15 s; quem não apostou fica de fora", () => {
    const table = rigged("10♠,9♥,Q♦,7♣,5♥");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 1);
    table.bet(bank, "ana", 100, 0, 0, 1000);
    expect(table.view().phase).toBe("betting");
    expect(table.wake()).toBe(1000 + CASINO.betMs);
    table.tick(bank, 1000 + CASINO.betMs - 1);
    expect(table.view().phase).toBe("betting");
    table.tick(bank, 1000 + CASINO.betMs);
    expect(table.view().phase).toBe("playing");
    expect(table.view().seats[1]).toMatchObject({ account: "beto", bet: null, hands: [] });
    expect(table.view().seats[0]!.hands[0]!.cards).toHaveLength(2);
  });

  it("as apostas fecham antes quando todos apostaram", () => {
    const table = rigged("10♠,9♥,8♦,Q♦,7♣,6♣,5♥");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 1);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.bet(bank, "beto", 50, 0, 0, 10);
    expect(table.view().phase).toBe("playing");
    expect(table.view().seats.map((s) => s?.hands[0]?.cards.map((c) => c.r))).toEqual(
      [["10", "Q"], ["9", "7"], undefined, undefined, undefined, undefined, undefined]);
    expect(table.view().dealer.cards[0]).toEqual({ r: "8", s: "♦" });
  });
});

describe("estado salvo", () => {
  it("fromJSON(toJSON()) no meio da vez continua igual", () => {
    const spec = "8♠,9♥,8♦,7♣,3♥,2♣,10♦";
    const { table, bank } = solo(spec);
    table.act(bank, "ana", "split", 1000);
    const copy = Table.fromJSON(table.toJSON(), () => riggedShoe(spec), CASINO.turnMs, 0);
    expect(copy.view()).toEqual(table.view());
    expect(copy.wake()).toBe(table.wake());
    const b2 = fakeBank();
    copy.act(b2.bank, "ana", "stand", 2000);
    copy.act(b2.bank, "ana", "stand", 3000);
    expect(copy.view().dealer.cards[2]).toEqual({ r: "10", s: "♦" });
    expect(copy.view().seats[0]!.hands.map((h) => h.result)).toEqual(["win", "win"]);
    expect(copy.toJSON()).not.toBe(table.toJSON());
  });

  it("settledRound avisa uma vez por rodada, mesmo depois de salvar", () => {
    const { table, bank } = solo("10♠,9♥,Q♦,7♣,5♥");
    expect(table.settledRound()).toBeNull();
    table.act(bank, "ana", "stand", 1000);
    const copy = Table.fromJSON(table.toJSON());
    expect(table.settledRound()).toBe(1);
    expect(table.settledRound()).toBeNull();
    expect(copy.settledRound()).toBe(1);
    expect(Table.fromJSON(table.toJSON()).settledRound()).toBeNull();
  });
});

describe("sapato", () => {
  it("passado o corte, troca o sapato no pagamento e avisa até a próxima distribuição", () => {
    const { table, bank } = solo("10♠,9♥,Q♦,7♣,5♥");
    expect(table.view().shuffled).toBe(false);
    table.act(bank, "ana", "stand", 1000);
    expect(table.view().shuffled).toBe(true);
    table.bet(bank, "ana", 100, 0, 0, 100_000);
    // O sapato novo começa do início.
    expect(table.view().seats[0]!.hands[0]!.cards.map((c) => c.r)).toEqual(["10", "Q"]);
    expect(table.view().shuffled).toBe(false);
    expect(table.view().round).toBe(2);
  });
});

describe("cadeiras", () => {
  it("cadeira ocupada, já sentado e levantar", () => {
    const table = rigged("10♠");
    table.sit("ana", 0);
    expect(() => table.sit("beto", 0)).toThrow("Cadeira ocupada");
    expect(() => table.sit("ana", 2)).toThrow("Você já está sentado");
    expect(() => table.sit("beto", 7)).toThrow("Cadeira inválida");
    table.stand("ana");
    expect(table.view().seats[0]).toBeNull();
    table.sit("beto", 0);
  });

  it("levantar no meio da mão vira stand e libera a cadeira só no fim da rodada", () => {
    const table = rigged("10♠,10♥,9♦,9♣,7♥,8♣,5♠");
    const { bank, of } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 1);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.bet(bank, "beto", 100, 0, 0, 0);
    table.stand("ana");
    expect(table.view().seats[0]!.hands[0]!.done).toBe(true);
    expect(table.wake()).toBe(0);
    table.tick(bank, 10);
    expect(table.view().turn).toEqual({ seat: 1, hand: 0 });
    table.act(bank, "beto", "stand", 20);
    expect(table.view().phase).toBe("settled");
    expect(table.view().seats[0]).toBeNull();
    // A mão de ana (20) contra o dealer 19 foi paga normalmente.
    expect(of("ana")).toBe(100);
  });
});

describe("ações fora da hora", () => {
  it("fora da vez, act dá \"Não é a sua vez\"", () => {
    const table = rigged("10♠,10♥,9♦,9♣,7♥,8♣,5♠");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 1);
    expect(() => table.act(bank, "ana", "hit", 0)).toThrow("Não é a sua vez");
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.bet(bank, "beto", 100, 0, 0, 0);
    expect(() => table.act(bank, "beto", "hit", 0)).toThrow("Não é a sua vez");
    expect(() => table.act(bank, "caio", "hit", 0)).toThrow("Não é a sua vez");
  });

  it("limites de aposta", () => {
    const table = rigged("10♠,10♥,9♦,9♣");
    const { bank, of } = fakeBank();
    expect(() => table.bet(bank, "ana", 100, 0, 0, 0)).toThrow("Sente numa cadeira para apostar");
    table.sit("ana", 0);
    expect(() => table.bet(bank, "ana", 9, 0, 0, 0)).toThrow("Aposta entre 10 e 2000");
    expect(() => table.bet(bank, "ana", 2001, 0, 0, 0)).toThrow("Aposta entre 10 e 2000");
    expect(() => table.bet(bank, "ana", 10.5, 0, 0, 0)).toThrow("Aposta entre 10 e 2000");
    expect(() => table.bet(bank, "ana", 100, 251, 0, 0)).toThrow("Aposta lateral até 250");
    expect(() => table.bet(bank, "ana", 100, 0, -1, 0)).toThrow("Aposta lateral até 250");
    // As fichas são de 5, 25, 100, 500 e 1000: toda aposta é múltipla de 5.
    expect(() => table.bet(bank, "ana", 12, 0, 0, 0)).toThrow("Aposte em múltiplos de 5");
    expect(() => table.bet(bank, "ana", 100, 7, 0, 0)).toThrow("Aposte em múltiplos de 5");
    expect(() => table.bet(bank, "ana", 100, 0, 33, 0)).toThrow("Aposte em múltiplos de 5");
    expect(of("ana")).toBe(0);
    expect(table.view().phase).toBe("idle");
  });

  it("apostas fechadas durante a rodada e uma aposta por rodada", () => {
    const table = rigged("10♠,10♥,9♦,9♣");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.sit("beto", 1);
    table.bet(bank, "ana", 100, 0, 0, 0);
    expect(() => table.bet(bank, "ana", 100, 0, 0, 0)).toThrow("Você já apostou");
    table.tick(bank, CASINO.betMs);
    expect(() => table.bet(bank, "beto", 100, 0, 0, 0)).toThrow("Apostas fechadas");
  });

  it("banco recusando o débito não muda a mesa", () => {
    const table = rigged("10♠,10♥,9♦,9♣");
    table.sit("ana", 0);
    const before = table.toJSON();
    expect(() => table.bet(fakeBank(true).bank, "ana", 100, 0, 0, 0)).toThrow("Fichas insuficientes");
    expect(table.toJSON()).toBe(before);
  });

  it("dobrar sem fichas não muda a mão", () => {
    const { table } = solo("5♠,9♥,6♦,7♣,10♥,2♣");
    const before = table.toJSON();
    expect(() => table.act(fakeBank(true).bank, "ana", "double", 1000)).toThrow("Fichas insuficientes");
    expect(table.toJSON()).toBe(before);
  });
});

describe("sequência", () => {
  it("soma 1 a cada rodada ganha e zera na perdida", () => {
    const table = rigged("10♠,9♥,Q♦,7♣,2♥,10♠,9♥,Q♦,7♣,2♥,10♠,9♥,Q♦,7♣,5♥");
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.act(bank, "ana", "stand", 1);
    expect(table.view().seats[0]!.streak).toBe(1);
    table.bet(bank, "ana", 100, 0, 0, 2);
    table.act(bank, "ana", "stand", 3);
    expect(table.view().seats[0]!.streak).toBe(2);
    table.bet(bank, "ana", 100, 0, 0, 4);
    table.act(bank, "ana", "stand", 5);
    expect(table.view().seats[0]!.streak).toBe(0);
  });
});

describe("prazo da vez encurtado (CASINO_TURN_MS dos testes)", () => {
  it("vale na vez e no seguro, inclusive depois de recarregar", () => {
    const shoe = () => riggedShoe("10♠,A♥,9♦,7♣");
    const table = new Table(shoe, 3000);
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.bet(bank, "ana", 100, 0, 0, 1000);
    expect(table.view().phase).toBe("insurance");
    expect(table.wake()).toBe(4000);
    const loaded = Table.fromJSON(table.toJSON(), shoe, 3000);
    loaded.insurance(bank, "ana", false, 2000);
    expect(loaded.view().phase).toBe("playing");
    expect(loaded.wake()).toBe(5000);
  });
});

describe("vez do dealer, uma carta por vez", () => {
  // Ana para em 20; o dealer mostra 2 e 3 e precisa de 10♦ e depois 6♣ para chegar a 21.
  const start = () => {
    const table = new Table(() => riggedShoe("10♠,2♥,Q♦,3♣,10♦,6♣"));
    const b = fakeBank();
    table.sit("ana", 0);
    table.bet(b.bank, "ana", 100, 0, 0, 0);
    table.act(b.bank, "ana", "stand", 1000);
    return { table, ...b };
  };

  it("vira a carta escondida, depois puxa uma carta a cada passo e só então paga", () => {
    const { table, bank, of } = start();
    let view = table.view();
    expect(view.phase).toBe("dealer");
    expect(view.dealer.cards).toEqual([{ r: "2", s: "♥" }, { r: "3", s: "♣" }]);
    expect(table.wake()).toBe(1000 + CASINO.dealerMs);
    table.tick(bank, 1000 + CASINO.dealerMs - 1);
    expect(table.view().dealer.cards).toHaveLength(2);
    table.tick(bank, 1000 + CASINO.dealerMs);
    view = table.view();
    expect(view.phase).toBe("dealer");
    expect(view.dealer.cards).toHaveLength(3);
    expect(of("ana")).toBe(-100);
    table.tick(bank, 1000 + 2 * CASINO.dealerMs);
    expect(table.view().dealer.cards).toHaveLength(4);
    expect(table.view().phase).toBe("dealer");
    table.tick(bank, 1000 + 3 * CASINO.dealerMs);
    view = table.view();
    expect(view.phase).toBe("settled");
    expect(view.dealer.total).toBe(21);
    expect(view.seats[0]!.hands[0]!.result).toBe("lose");
    // Paga a rodada, só resta o prazo de quem ficar parado (contado da última jogada, em 1000).
    expect(table.wake()).toBe(1000 + CASINO.awayMs);
  });

  it("um tick atrasado alcança todos os passos de uma vez", () => {
    const { table, bank } = start();
    table.tick(bank, 60_000);
    expect(table.view().phase).toBe("settled");
    expect(table.view().dealer.cards).toHaveLength(4);
  });

  it("recarregar no meio da vez do dealer continua de onde parou", () => {
    const { table, bank } = start();
    table.tick(bank, 1000 + CASINO.dealerMs);
    const copy = Table.fromJSON(table.toJSON(), () => riggedShoe("10♠,2♥,Q♦,3♣,10♦,6♣"));
    expect(copy.view()).toEqual(table.view());
    copy.tick(bank, 1000 + 3 * CASINO.dealerMs);
    expect(copy.view().phase).toBe("settled");
  });

  it("sem mão viva o dealer só vira a carta e paga", () => {
    const table = new Table(() => riggedShoe("10♠,2♥,Q♦,3♣,K♦"));
    const { bank } = fakeBank();
    table.sit("ana", 0);
    table.bet(bank, "ana", 100, 0, 0, 0);
    table.act(bank, "ana", "hit", 1000);
    expect(table.view().phase).toBe("dealer");
    table.tick(bank, 1000 + CASINO.dealerMs);
    expect(table.view().phase).toBe("settled");
    expect(table.view().dealer.cards).toHaveLength(2);
  });

  it("apostar ou agir durante a vez do dealer é recusado", () => {
    const { table, bank } = start();
    expect(() => table.act(bank, "ana", "hit", 1100)).toThrow("Não é a sua vez");
    expect(() => table.bet(bank, "ana", 100, 0, 0, 1100)).toThrow("Apostas fechadas");
  });
});

describe("all-in", () => {
  it("passa do limite da mesa, mas não do mínimo", () => {
    const table = rigged("10♠,9♥,Q♦,7♣,5♥");
    const { bank, of } = fakeBank();
    table.sit("ana", 0);
    expect(() => table.bet(bank, "ana", 5, 0, 0, 0, true)).toThrow("All-in precisa de pelo menos 10 fichas");
    table.bet(bank, "ana", 25_000, 0, 0, 0, true);
    expect(of("ana")).toBe(-25_000);
    expect(table.view().seats[0]!.bet).toEqual({ main: 25_000, pairs: 0, three: 0 });
  });
});

describe("parado na mesa por 5 minutos", () => {
  it("quem senta e não aposta sai da cadeira depois de awayMs", () => {
    const table = rigged("10♠,9♥,Q♦,7♣,5♥");
    const { bank } = fakeBank();
    table.sit("ana", 0, 1000);
    expect(table.wake()).toBe(1000 + CASINO.awayMs);
    table.tick(bank, 1000 + CASINO.awayMs - 1);
    expect(table.view().seats[0]).not.toBeNull();
    table.tick(bank, 1000 + CASINO.awayMs);
    expect(table.view().seats[0]).toBeNull();
    expect(table.wake()).toBeNull();
  });

  it("apostar e jogar renovam o prazo; no meio de uma rodada apostada ninguém sai", () => {
    const table = rigged("10♠,9♥,Q♦,7♣,5♥");
    const { bank } = fakeBank();
    table.sit("ana", 0, 0);
    table.bet(bank, "ana", 100, 0, 0, 60_000);
    // Na vez dela o prazo de 5 minutos não vale (o da vez, sim).
    expect(table.wake()).toBe(60_000 + CASINO.turnMs);
    table.act(bank, "ana", "stand", 70_000);
    expect(table.view().phase).toBe("settled");
    expect(table.wake()).toBe(70_000 + CASINO.awayMs);
    table.tick(bank, 70_000 + CASINO.awayMs);
    expect(table.view().seats[0]).toBeNull();
  });

  it("mesa salva antes do prazo existir conta a partir do próximo tick", () => {
    const table = rigged("10♠,9♥,Q♦,7♣,5♥");
    const { bank } = fakeBank();
    table.sit("ana", 0, 0);
    const old = JSON.parse(table.toJSON());
    delete old.seats[0].seen;
    const loaded = Table.fromJSON(JSON.stringify(old), undefined, CASINO.turnMs, 0);
    expect(loaded.wake()).toBeNull();
    loaded.tick(bank, 50_000);
    expect(loaded.view().seats[0]).not.toBeNull();
    expect(loaded.wake()).toBe(50_000 + CASINO.awayMs);
  });
});
