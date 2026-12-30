// Mesa de blackjack do Cassino: a máquina de estados da rodada.
// Não conhece SQL nem relógio: as fichas passam pelo `Bank` e o tempo chega em `now`.
import {
  CASINO, canSplit, dealerHits, handValue, isBlackjack, perfectPairs, twentyOnePlus3, type Card,
} from "../../shared/blackjack";
import type { Action, Phase, PublicHand, PublicSeat, TableView } from "../../shared/protocol";
import { draw, newShoe, pastCut, type Shoe } from "./shoe";

/** O lado das carteiras que a mesa usa. `win` é o lucro líquido da rodada, para o recorde. */
export interface Bank {
  debit(account: string, n: number): void;
  credit(account: string, n: number, win?: number): void;
}

interface Hand extends PublicHand {
  /** Veio de uma divisão: 21 com duas cartas não é blackjack. */
  split: boolean;
}

interface Seat extends Omit<PublicSeat, "hands" | "active"> {
  hands: Hand[];
  /** Rodadas seguidas em que o prazo acabou sem a pessoa agir. */
  idle: number;
  /** Já perdeu uma vez nesta rodada: a ausência conta uma vez só por rodada. */
  missed: boolean;
  /** Pediu para levantar no meio da rodada: sai no pagamento. */
  leaving: boolean;
  /** Saldo da rodada até agora: créditos menos débitos. */
  net: number;
  /** Último gesto na mesa (sentar, apostar, jogar, seguro). Mesa salva antes disso não tem: conta do próximo tick. */
  seen?: number;
}

interface State {
  phase: Phase;
  seats: (Seat | null)[];
  dealer: Card[];
  turn: { seat: number; hand: number } | null;
  deadline: number | null;
  shuffled: boolean;
  round: number;
  shoe: Shoe;
  /** Rodada paga e ainda não entregue por `settledRound`. */
  settled: number | null;
}

const isTen = (card: Card) => handValue([card]).total === 10;
const isInt = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;
// 21 ou estouro encerram a mão sem a pessoa precisar parar.
const closeAt21 = (hand: Hand) => {
  if (handValue(hand.cards).total >= 21) hand.done = true;
};

export class Table {
  private s: State;

  /**
   * `turnMs` é o prazo da vez e do seguro; só os testes o encurtam. `dealerMs` é a pausa entre as
   * cartas do dealer; com 0 (testes de regra) o dealer joga tudo de uma vez.
   */
  constructor(
    private shoe: () => Shoe = newShoe, private turnMs: number = CASINO.turnMs, private dealerMs: number = CASINO.dealerMs,
  ) {
    this.s = {
      phase: "idle", seats: Array(CASINO.seats).fill(null), dealer: [], turn: null, deadline: null,
      shuffled: false, round: 0, shoe: shoe(), settled: null,
    };
  }

  static fromJSON(json: string, shoe?: () => Shoe, turnMs: number = CASINO.turnMs, dealerMs: number = CASINO.dealerMs): Table {
    // Sem passar pelo construtor, para não embaralhar um sapato que seria jogado fora.
    const table = Object.create(Table.prototype) as Table;
    table.shoe = shoe ?? newShoe;
    table.turnMs = turnMs;
    table.dealerMs = dealerMs;
    table.s = JSON.parse(json) as State;
    return table;
  }

  toJSON(): string {
    return JSON.stringify(this.s);
  }

  view(): TableView {
    const { s } = this;
    // A carta virada só aparece depois da vez dos jogadores (ou no peek que acha blackjack).
    const hidden = s.phase === "insurance" || s.phase === "playing";
    const cards = s.dealer.map((card, i) => (hidden && i === 1 ? null : card));
    const visible = cards.filter((card): card is Card => card !== null);
    return {
      phase: s.phase,
      seats: s.seats.map((seat, i) => seat && {
        account: seat.account,
        bet: seat.bet && { ...seat.bet },
        hands: seat.hands.map(({ split: _, ...hand }) => ({ ...hand, cards: [...hand.cards] })),
        active: s.turn?.seat === i ? s.turn.hand : null,
        insurance: seat.insurance,
        ...(seat.side ? { side: { ...seat.side } } : {}),
        streak: seat.streak,
      }),
      dealer: { cards, total: visible.length ? handValue(visible).total : null },
      turn: s.turn && { ...s.turn },
      deadline: s.deadline,
      shuffled: s.shuffled,
      round: s.round,
    };
  }

  sit(account: string, seat: number, now = 0): void {
    if (!isInt(seat, 0, CASINO.seats - 1)) throw new Error("Cadeira inválida");
    if (this.seatOf(account) !== null) throw new Error("Você já está sentado");
    if (this.s.seats[seat]) throw new Error("Cadeira ocupada");
    this.s.seats[seat] = {
      account, bet: null, hands: [], insurance: null, streak: 0, idle: 0, missed: false, leaving: false, net: 0, seen: now,
    };
  }

  stand(account: string): void {
    const i = this.seatOf(account);
    if (i === null) throw new Error("Você não está sentado");
    const seat = this.s.seats[i]!;
    if (!this.inRound(seat)) {
      this.s.seats[i] = null;
      // Quem saiu podia ser o único sem aposta: as apostas fecham no próximo tick.
      if (this.s.phase === "betting" && this.allBet()) this.s.deadline = 0;
      return;
    }
    seat.leaving = true;
    for (const hand of seat.hands) hand.done = true;
    if (this.s.phase === "insurance" && seat.insurance === null) seat.insurance = 0;
    // A vez (ou o seguro) dele acabou: o próximo tick segue a rodada.
    if (this.s.phase === "playing" && this.s.turn?.seat === i) this.s.deadline = 0;
    if (this.s.phase === "insurance" && this.allInsured()) this.s.deadline = 0;
  }

  /** `allIn` libera a principal acima do limite da mesa (só o mínimo vale). */
  bet(bank: Bank, account: string, main: number, pairs: number, three: number, now: number, allIn = false): void {
    const i = this.seatOf(account);
    if (i === null) throw new Error("Sente numa cadeira para apostar");
    const { phase } = this.s;
    if (phase !== "idle" && phase !== "settled" && phase !== "betting") throw new Error("Apostas fechadas");
    const seat = this.s.seats[i]!;
    if (phase === "betting" && seat.bet) throw new Error("Você já apostou");
    if (allIn && !isInt(main, CASINO.minBet, Number.MAX_SAFE_INTEGER)) throw new Error(`All-in precisa de pelo menos ${CASINO.minBet} fichas`);
    if (!allIn && !isInt(main, CASINO.minBet, CASINO.maxBet)) throw new Error(`Aposta entre ${CASINO.minBet} e ${CASINO.maxBet}`);
    if (!isInt(pairs, 0, CASINO.maxSide) || !isInt(three, 0, CASINO.maxSide)) {
      throw new Error(`Aposta lateral até ${CASINO.maxSide}`);
    }
    // As fichas são de 5, 25, 100 e 500.
    if (main % 5 || pairs % 5 || three % 5) throw new Error("Aposte em múltiplos de 5");
    bank.debit(account, main + pairs + three);
    if (phase !== "betting") this.openRound(now);
    seat.bet = { main, pairs, three };
    seat.net = -(main + pairs + three);
    seat.seen = now;
    if (this.allBet()) this.deal(bank, now);
  }

  insurance(bank: Bank, account: string, take: boolean, now: number): void {
    const i = this.seatOf(account);
    const seat = i === null ? null : this.s.seats[i]!;
    if (this.s.phase !== "insurance" || !seat?.bet || seat.leaving) throw new Error("Seguro fechado");
    if (seat.insurance !== null) throw new Error("Você já decidiu o seguro");
    const cost = Math.floor(seat.bet.main / 2);
    if (take) {
      bank.debit(account, cost);
      seat.net -= cost;
    }
    seat.insurance = take ? cost : 0;
    seat.seen = now;
    if (this.allInsured()) this.peek(bank, now);
  }

  act(bank: Bank, account: string, action: Action, now: number): void {
    const { turn } = this.s;
    const seat = turn && this.s.seats[turn.seat];
    if (this.s.phase !== "playing" || !turn || seat?.account !== account || seat.leaving) {
      throw new Error("Não é a sua vez");
    }
    const hand = seat.hands[turn.hand]!;
    switch (action) {
      case "hit":
        hand.cards.push(draw(this.s.shoe));
        break;
      case "stand":
        hand.done = true;
        break;
      case "double":
        if (hand.cards.length !== 2) throw new Error("Não dá para dobrar");
        bank.debit(account, hand.bet);
        seat.net -= hand.bet;
        hand.bet *= 2;
        hand.doubled = true;
        hand.cards.push(draw(this.s.shoe));
        hand.done = true;
        break;
      case "split": {
        if (!canSplit(hand.cards, seat.hands.length)) throw new Error("Não dá para dividir");
        bank.debit(account, hand.bet);
        seat.net -= hand.bet;
        const other: Hand = { cards: [hand.cards.pop()!], bet: hand.bet, doubled: false, done: false, split: true };
        hand.split = true;
        seat.hands.splice(turn.hand + 1, 0, other);
        hand.cards.push(draw(this.s.shoe));
        other.cards.push(draw(this.s.shoe));
        // Ases divididos recebem só uma carta cada.
        if (hand.cards[0]!.r === "A") hand.done = other.done = true;
        closeAt21(other);
        break;
      }
      default:
        throw new Error("Jogada inválida");
    }
    closeAt21(hand);
    seat.idle = 0;
    seat.missed = false;
    seat.seen = now;
    if (hand.done) this.advance(bank, now);
    else this.s.deadline = now + this.turnMs;
  }

  tick(bank: Bank, now: number): void {
    // Cada passo marca o próximo prazo a partir de `now`, então o laço sempre termina.
    while (this.s.deadline !== null && this.s.deadline <= now) {
      const { phase, turn } = this.s;
      if (phase === "betting") this.deal(bank, now);
      else if (phase === "insurance") {
        for (const seat of this.s.seats) if (seat?.bet && seat.insurance === null) seat.insurance = 0;
        this.peek(bank, now);
      } else if (phase === "playing" && turn) {
        const seat = this.s.seats[turn.seat]!;
        const hand = seat.hands[turn.hand]!;
        // Mão já parada aqui é de quem levantou; senão o tempo acabou.
        if (!hand.done) {
          hand.done = true;
          if (!seat.missed) seat.idle++;
          seat.missed = true;
        }
        this.advance(bank, now);
      } else if (phase === "dealer") this.dealerStep(bank);
      else this.s.deadline = null;
    }
    this.sweepAway(now);
  }

  /** O próximo prazo da rodada ou a hora em que alguém parado na mesa sai, o que vier antes. */
  wake(): number | null {
    const times = [this.s.deadline, ...this.s.seats.map((seat) => seat && !this.inRound(seat) && seat.seen !== undefined
      ? seat.seen + CASINO.awayMs : null)].filter((t): t is number => t !== null);
    return times.length ? Math.min(...times) : null;
  }

  // Quem passa `awayMs` sentado sem apostar nem jogar sai da cadeira (fora de uma rodada em que tem aposta).
  private sweepAway(now: number): void {
    const { s } = this;
    for (const [i, seat] of s.seats.entries()) {
      if (!seat || this.inRound(seat)) continue;
      seat.seen ??= now;
      if (now - seat.seen < CASINO.awayMs) continue;
      s.seats[i] = null;
      if (s.phase === "betting" && this.allBet()) s.deadline = Math.min(s.deadline ?? now, now);
    }
  }

  settledRound(): number | null {
    const round = this.s.settled;
    this.s.settled = null;
    return round;
  }

  private seatOf(account: string): number | null {
    const i = this.s.seats.findIndex((seat) => seat?.account === account);
    return i < 0 ? null : i;
  }

  private inRound(seat: Seat): boolean {
    const { phase } = this.s;
    return !!seat.bet && phase !== "idle" && phase !== "settled";
  }

  private allBet(): boolean {
    return this.s.seats.every((seat) => !seat || seat.bet);
  }

  private allInsured(): boolean {
    return this.s.seats.every((seat) => !seat?.bet || seat.insurance !== null);
  }

  private openRound(now: number): void {
    const { s } = this;
    for (const seat of s.seats) {
      if (!seat) continue;
      Object.assign(seat, { bet: null, hands: [], insurance: null, net: 0, missed: false });
      delete seat.side;
    }
    Object.assign(s, { phase: "betting", dealer: [], turn: null, deadline: now + CASINO.betMs, round: s.round + 1 });
  }

  private deal(bank: Bank, now: number): void {
    const { s } = this;
    const players = s.seats.filter((seat): seat is Seat => !!seat?.bet);
    s.shuffled = false;
    for (const seat of players) {
      seat.hands = [{ cards: [draw(s.shoe)], bet: seat.bet!.main, doubled: false, done: false, split: false }];
    }
    s.dealer = [draw(s.shoe)];
    for (const seat of players) seat.hands[0]!.cards.push(draw(s.shoe));
    s.dealer.push(draw(s.shoe));
    const up = s.dealer[0]!;
    for (const seat of players) {
      const hand = seat.hands[0]!;
      hand.done = seat.leaving || isBlackjack(hand.cards, false);
      this.paySides(bank, seat, up);
    }
    if (up.r === "A") {
      s.phase = "insurance";
      s.deadline = now + this.turnMs;
      for (const seat of players) if (seat.leaving) seat.insurance = 0;
      if (this.allInsured()) this.peek(bank, now);
    } else this.peek(bank, now);
  }

  // As laterais são pagas logo na distribuição; perdidas, ficam com a banca.
  private paySides(bank: Bank, seat: Seat, up: Card): void {
    const { pairs, three } = seat.bet!;
    if (!pairs && !three) return;
    const [a, b] = seat.hands[0]!.cards as [Card, Card];
    const side: NonNullable<Seat["side"]> = { paid: 0 };
    const pair = pairs ? perfectPairs(a, b) : null;
    if (pair) {
      side.pairs = pair.kind;
      side.paid += pairs * (pair.pays + 1);
    }
    const trio = three ? twentyOnePlus3(a, b, up) : null;
    if (trio) {
      side.three = trio.kind;
      side.paid += three * (trio.pays + 1);
    }
    seat.side = side;
    if (side.paid) this.pay(bank, seat, side.paid, false);
  }

  // Peek: com Ás ou 10 à mostra, o blackjack do dealer encerra a rodada antes da vez dos jogadores.
  private peek(bank: Bank, now: number): void {
    const up = this.s.dealer[0]!;
    if ((up.r === "A" || isTen(up)) && isBlackjack(this.s.dealer, false)) return this.settle(bank);
    this.s.phase = "playing";
    this.advance(bank, now);
  }

  // Passa a vez para a próxima mão aberta, da cadeira 1 à 7; sem nenhuma, joga o dealer.
  private advance(bank: Bank, now: number): void {
    const { s } = this;
    for (const [i, seat] of s.seats.entries()) {
      if (!seat?.bet) continue;
      const hand = seat.hands.findIndex((h) => !h.done);
      if (hand < 0) continue;
      s.turn = { seat: i, hand };
      s.deadline = now + this.turnMs;
      return;
    }
    // A vez do dealer anda no relógio: primeiro vira a carta escondida, depois puxa uma por vez.
    s.phase = "dealer";
    s.turn = null;
    s.deadline = now + this.dealerMs;
    if (!this.dealerMs) while (s.phase === "dealer") this.dealerStep(bank);
  }

  /**
   * Um passo do dealer: puxa uma carta enquanto precisa, senão paga. O próximo prazo conta do
   * anterior (não de `now`), para um tick atrasado alcançar todos os passos de uma vez.
   */
  private dealerStep(bank: Bank): void {
    const { s } = this;
    const live = s.seats.some((seat) => seat?.bet && seat.hands.some((h) =>
      handValue(h.cards).total <= 21 && !isBlackjack(h.cards, h.split)));
    if (live && dealerHits(s.dealer)) {
      s.dealer.push(draw(s.shoe));
      s.deadline = s.deadline! + this.dealerMs;
    } else this.settle(bank);
  }

  private settle(bank: Bank): void {
    const { s } = this;
    const dealer = handValue(s.dealer).total;
    const dealerBj = isBlackjack(s.dealer, false);
    for (const [i, seat] of s.seats.entries()) {
      if (!seat?.bet) continue;
      let total = 0;
      for (const hand of seat.hands) {
        const mine = handValue(hand.cards).total;
        const natural = isBlackjack(hand.cards, hand.split);
        const [result, paid]: [NonNullable<PublicHand["result"]>, number] =
          mine > 21 ? ["bust", 0]
          : natural && dealerBj ? ["push", hand.bet]
          : natural ? ["blackjack", Math.floor(hand.bet * 2.5)]
          : dealerBj || (dealer <= 21 && dealer > mine) ? ["lose", 0]
          : dealer === mine ? ["push", hand.bet]
          : ["win", hand.bet * 2];
        Object.assign(hand, { result, paid, done: true });
        total += paid;
      }
      // Seguro paga 2:1, mais o próprio seguro de volta.
      if (dealerBj && seat.insurance) total += seat.insurance * 3;
      if (total) this.pay(bank, seat, total, true);
      if (seat.net > 0) seat.streak++;
      else if (seat.net < 0) seat.streak = 0;
      if (seat.leaving || seat.idle >= CASINO.maxIdle) s.seats[i] = null;
    }
    Object.assign(s, { phase: "settled", turn: null, deadline: null, settled: s.round });
    if (pastCut(s.shoe)) {
      s.shoe = this.shoe();
      s.shuffled = true;
    }
  }

  // Só o crédito do pagamento leva o lucro da rodada para o recorde; o das laterais, não.
  private pay(bank: Bank, seat: Seat, n: number, record: boolean): void {
    const net = seat.net + n;
    bank.credit(seat.account, n, record && net > 0 ? net : undefined);
    seat.net = net;
  }
}
