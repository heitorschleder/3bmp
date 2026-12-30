import { useRef, useState } from "preact/hooks";
import { CASINO, PAIR_LABEL, THREE_LABEL, handValue, type Card as CardData } from "../../shared/blackjack";
import type { Phase, PublicHand, PublicSeat, TableView } from "../../shared/protocol";
import type { RoomClient } from "../room";
import { Actions, Deadline } from "./Actions";
import { Bank, attempt, fmt } from "./Bank";
import { BetBar } from "./BetBar";
import { Card } from "./Card";
import { ChipStack, SPOT_LABEL, type Spot, dragging, pending, sum, takeChip, target } from "./chips";
import { useTableMotion } from "./motion";
import { Ranking } from "./Ranking";

const PHASES: Record<Phase, string> = {
  idle: "Esperando apostas", betting: "Apostas abertas", insurance: "Seguro",
  playing: "Em jogo", dealer: "Vez do dealer", settled: "Rodada paga",
};

const RESULTS: Record<NonNullable<PublicHand["result"]>, [label: string, tone: string]> = {
  blackjack: ["Blackjack!", "bg-[#e3c47d] text-[#1a1408]"],
  win: ["Ganhou", "bg-[#2f8f5b] text-white"],
  // Empate: a aposta volta inteira, sem prêmio e sem perda.
  push: ["Empate, aposta de volta", "bg-[#55524c] text-white"],
  lose: ["Perdeu", "bg-black/60 text-[#e0796f]"],
  bust: ["Estourou", "bg-[#8c2a22] text-white"],
};

// Cadeiras num arco: a do meio mais perto de quem olha, as das pontas subindo para o dealer.
const lift = (i: number) => `${-((i - (CASINO.seats - 1) / 2) ** 2) * 5}px`;

/** Total da mão: o mole aparece com os dois valores (7/17), menos no 21. */
function total(cards: CardData[]) {
  const { total: t, soft } = handValue(cards);
  return soft && t < 21 ? `${t - 10}/${t}` : String(t);
}

/** A mesa: dealer no alto, as 7 cadeiras em arco e, embaixo, a vez, as apostas e a banca. */
export default function Table({ room }: { room: RoomClient }) {
  const table = room.casino.value;
  const me = room.me.value;
  const nick = (id: string) => room.accountOf(id)?.nick ?? "Conta removida";
  const root = useRef<HTMLElement>(null);
  useTableMotion(root, table);
  if (!table) {
    return <section ref={root} aria-label="Mesa de blackjack" class="p-4 text-muted-foreground">Abrindo a mesa…</section>;
  }
  const mine = table.seats.findIndex((seat) => seat?.account === me);
  const seated = mine >= 0;
  const betting = seated && betOpen(table, table.seats[mine]!);

  return (
    // contain: a largura da fileira de cadeiras não pode alargar a página no celular; ela rola dentro da mesa.
    <section ref={root} aria-label="Mesa de blackjack" class="flex min-h-0 flex-1 flex-col bg-[#0a0c0b] [contain:inline-size]">
      {/* No alto: o saldo à esquerda, o momento da rodada e o ranking à direita. */}
      <header class="flex flex-wrap items-center gap-x-5 gap-y-2 border-b px-4 py-2.5">
        <Bank room={room} />
        <span class="flex-1" />
        <div class="flex items-baseline gap-2">
          <h2 class="font-display text-xl tracking-wide">{PHASES[table.phase]}</h2>
          {table.round > 0 && <span class="text-sm tabular-nums text-muted-foreground">Rodada {fmt(table.round)}</span>}
        </div>
        <Ranking room={room} />
      </header>

      {/* A mesa rola por dentro quando a janela é baixa: nenhuma cadeira fica escondida atrás dos controles. */}
      <div class="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        {/* O feltro: a única coisa ousada da tela. Inclinado em perspectiva, só com CSS. */}
        <div class="relative isolate flex min-h-full flex-col overflow-hidden [perspective:1100px]">
          <div aria-hidden class="absolute -inset-x-[8%] top-[2%] -bottom-[28%] -z-10 origin-top rounded-b-[50%_42%] border-[14px] border-t-0 border-[#2a1b12] bg-[radial-gradient(ellipse_at_50%_18%,#1f6e55_0%,#11463a_45%,#0a2c24_100%)] shadow-[inset_0_0_0_2px_#c8a45a,inset_0_30px_80px_rgba(0,0,0,.45),0_30px_60px_rgba(0,0,0,.6)] [transform:rotateX(28deg)]">
            <svg viewBox="0 0 1000 520" class="absolute inset-x-0 top-[12%] w-full" fill="none">
              <path id="felt-arc" d="M140,170 Q500,440 860,170" />
              <text class="fill-[#e3c47d]/60 font-display" font-size="44" letter-spacing="7" text-anchor="middle">
                <textPath href="#felt-arc" startOffset="50%">CASSININHO DOS GURIZES</textPath>
              </text>
            </svg>
          </div>

          <Shoe />
          <Dealer table={table} />

          <ol aria-label="Cadeiras"
            class="mt-auto flex snap-x items-end gap-2 overflow-x-auto px-3 pt-10 pb-4 md:justify-between md:overflow-visible md:px-5">
            {table.seats.map((seat, i) => (
              <li key={i} class="w-36 shrink-0 snap-center md:w-auto md:max-w-44 md:min-w-0 md:flex-1 md:shrink" style={{ "--lift": lift(i) }}>
                <div class="md:translate-y-[var(--lift)]">
                  {seat
                    ? <Seat room={room} table={table} seat={seat} index={i} nick={nick(seat.account)} mine={i === mine} betting={i === mine && betting} />
                    : <Empty room={room} index={i} canSit={!seated} />}
                </div>
              </li>
            ))}
          </ol>
          {/* Camada das partículas e das fichas voando: por cima de tudo, sem pegar cliques. */}
          <div data-fx aria-hidden class="pointer-events-none absolute inset-0 z-20 overflow-hidden" />
        </div>
      </div>

      <footer class="grid gap-3 border-t bg-card px-4 py-3">
        {/* A vez do dealer anda sozinha: sem barra de prazo. */}
        {table.deadline !== null && table.phase !== "dealer" && (
          <Deadline deadline={table.deadline} total={table.phase === "betting" ? CASINO.betMs : CASINO.turnMs} />
        )}
        <Dock room={room} table={table} mine={mine} nick={nick} />
      </footer>
    </section>
  );
}

/** O sapato do dealer: um monte de cartas viradas, com o mesmo verso das cartas da mesa. */
function Shoe() {
  return (
    <div data-shoe aria-hidden class="absolute top-5 right-6 h-[84px] w-[60px] rotate-[10deg] md:right-10">
      {[3, 2, 1, 0].map((n) => (
        <span key={n} class="card-back absolute inset-0 rounded-[7px]"
          style={{ transform: `translate(${n * 2.5}px, ${n * 2}px)` }} />
      ))}
    </div>
  );
}

function Dealer({ table }: { table: TableView }) {
  const { cards, total: points } = table.dealer;
  return (
    <div role="group" aria-label="Dealer" data-dealer class="flex flex-col items-center gap-1.5 pt-4">
      <p class="font-display text-sm tracking-[0.2em] text-white/50">DEALER</p>
      <div data-dealer-cards class="flex min-h-[118px] items-center">
        {cards.length ? cards.map((card, i) => <span key={i} data-card={`d-${i}`} class={i ? "-ml-10" : ""}><Card card={card} size="lg" /></span>)
          : <span class="h-[118px] w-[84px] rounded-[8px] border border-dashed border-white/15" />}
      </div>
      {points !== null && (
        <span data-badge class="rounded-full bg-black/50 px-2.5 font-display text-lg tabular-nums text-white">
          {points > 21 ? `${points}, estourou` : points}
        </span>
      )}
      {table.shuffled && (
        <p role="status" class="rounded-full border border-[#e3c47d]/40 bg-black/40 px-3 py-0.5 text-xs text-[#e3c47d]">Baralho novo embaralhado</p>
      )}
    </div>
  );
}

function Empty({ room, index, canSit }: { room: RoomClient; index: number; canSit: boolean }) {
  const [busy, setBusy] = useState(false);
  const circle = "mx-auto grid size-20 place-items-center rounded-full border-2 border-dashed font-display text-sm leading-tight";
  if (!canSit) {
    return <div class={`${circle} border-white/10 text-white/25`}>Cadeira {index + 1}</div>;
  }
  return (
    <button type="button" aria-label={`Sentar na cadeira ${index + 1}`} disabled={busy}
      onClick={async () => {
        setBusy(true);
        await attempt(() => room.request("casinoSit", { seat: index }));
        setBusy(false);
      }}
      class={`${circle} flex flex-col border-[#e3c47d]/50 text-[#e3c47d]/80 transition-colors hover:border-[#e3c47d] hover:bg-[#e3c47d]/10 hover:text-[#e3c47d] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none`}>
      <span>Cadeira {index + 1}</span>
      <span class="text-xs text-white/60">Sentar</span>
    </button>
  );
}

/** Quem está sentado pode montar a aposta: mesa parada, ou apostas abertas e ainda sem a sua. */
function betOpen(table: TableView, seat: PublicSeat) {
  return table.phase === "idle" || table.phase === "settled" || (table.phase === "betting" && !seat.bet);
}

const SHORT: Record<Spot, string> = { main: "Aposta", pairs: "PP", three: "21+3" };

/**
 * Um campo de aposta acima das cartas. Com a aposta aberta é onde as fichas caem (arrastando ou
 * clicando, que também escolhe o campo); a aposta montada substitui a da rodada anterior.
 */
function BetSpot({ spot, index, betting, placed }: { spot: Spot; index: number; betting: boolean; placed: number }) {
  const mine = pending.value[spot];
  const building = betting && sum(pending.value.main) + sum(pending.value.pairs) + sum(pending.value.three) > 0;
  const amount = building ? sum(mine) : placed;
  const main = spot === "main";
  const size = main ? 38 : 28;
  const chips = amount > 0 && (
    <ChipStack chips={building ? mine : undefined} amount={building ? undefined : amount} size={size} label={main ? fmt(amount) : `${SHORT[spot]} ${fmt(amount)}`} />
  );
  if (!betting) {
    if (!chips) return null;
    return <span data-chips={main ? index : undefined} title={SPOT_LABEL[spot]}>{chips}</span>;
  }
  const chosen = target.value === spot;
  const over = dragging.value === spot;
  return (
    <span data-drop={spot} data-seat-spot data-chips={main ? index : undefined} title={`${SPOT_LABEL[spot]}: solte as fichas aqui. Botão direito tira a última.`}
      onClick={() => (target.value = spot)}
      onContextMenu={(e) => {
        e.preventDefault();
        takeChip(spot);
      }}
      class={`grid cursor-pointer place-items-center rounded-full transition-[background-color,box-shadow,transform] ${over ? "scale-110 bg-[#e3c47d]/25 shadow-[0_0_0_3px_#e3c47d]" : dragging.value ? "shadow-[0_0_0_2px_rgba(227,196,125,.55)]" : ""}`}>
      {chips || (
        <span class={`grid place-items-center rounded-full border-2 border-dashed font-display leading-none ${main ? "size-[46px] text-xs" : "size-9 text-[10px]"} ${chosen ? "border-[#e3c47d] text-[#e3c47d]" : "border-white/35 text-white/55"}`}>
          {SHORT[spot]}
        </span>
      )}
    </span>
  );
}

function Seat({ room, table, seat, index, nick, mine, betting }: {
  room: RoomClient; table: TableView; seat: PublicSeat; index: number; nick: string; mine: boolean; betting: boolean;
}) {
  const playing = table.turn?.seat === index;
  const side = seat.side;
  // Lucro das laterais: o que voltou menos o que foi apostado nas duas.
  const sideNet = side && seat.bet ? side.paid - seat.bet.pairs - seat.bet.three : 0;
  return (
    <div role="group" aria-label={`Cadeira ${index + 1}: ${nick}`} class="flex flex-col items-center gap-1.5 text-center">
      {/* As fichas ficam acima das cartas, como na mesa de verdade: a principal no meio e as laterais dos lados. */}
      {(seat.bet || betting) && (
        <div class="flex items-end justify-center gap-1.5">
          <BetSpot spot="pairs" index={index} betting={betting} placed={seat.bet?.pairs ?? 0} />
          <BetSpot spot="main" index={index} betting={betting}
            placed={seat.bet ? seat.hands.reduce((n, hand) => n + hand.bet, 0) || seat.bet.main : 0} />
          <BetSpot spot="three" index={index} betting={betting} placed={seat.bet?.three ?? 0} />
        </div>
      )}

      <div class="flex flex-col items-center gap-1">
        {seat.hands.map((hand, h) => {
          const turn = playing && seat.active === h;
          // `paid` é o que voltou (aposta mais prêmio): o selo mostra só o lucro. `bet` já inclui a dobra.
          const profit = (hand.paid ?? 0) - hand.bet;
          const long = hand.cards.length > 3;
          return (
            <div key={h} data-hand={`${index}-${h}`} class={`flex flex-col items-center gap-1 rounded-xl p-1 ${turn ? "bg-[#e3c47d]/15 ring-2 ring-[#e3c47d]" : ""}`}>
              {/* Cada carta cobre a anterior só até o índice do canto, que continua à vista. Mãos longas apertam mais. */}
              <div class="flex">
                {hand.cards.map((card, c) => (
                  <span key={c} data-card={`s${index}-${h}-${c}`} class={c ? (long ? "-ml-[54px]" : "-ml-[48px]") : ""}><Card card={card} /></span>
                ))}
              </div>
              <div data-badge class="flex flex-wrap items-center justify-center gap-1">
                <span class="rounded-full bg-black/60 px-2.5 font-display text-lg tabular-nums text-white">{total(hand.cards)}</span>
                {hand.result && (
                  <span class={`whitespace-nowrap rounded-full px-2 font-display text-sm tracking-wide ${RESULTS[hand.result][1]}`}>
                    {RESULTS[hand.result][0]}{profit > 0 ? ` +${fmt(profit)}` : ""}
                  </span>
                )}
              </div>
              {seat.hands.length > 1 && <span class="text-[11px] text-white/60 tabular-nums">{fmt(hand.bet)}{hand.doubled ? ", dobrada" : ""}</span>}
            </div>
          );
        })}
      </div>

      {side && (side.pairs || side.three) && (
        <p data-side={index} class="rounded-lg border border-[#e3c47d]/60 bg-[#1a1408]/85 px-2 py-1 text-xs font-medium leading-snug text-[#f1dca8] shadow-[0_0_14px_rgba(227,196,125,.3)]">
          {side.pairs && <span class="block">Perfect Pairs: {PAIR_LABEL[side.pairs]}</span>}
          {side.three && <span class="block">21+3: {THREE_LABEL[side.three]}</span>}
          {sideNet !== 0 && <b class={`font-display text-base ${sideNet > 0 ? "text-[#7fe0a5]" : "text-[#e0796f]"}`}>{sideNet > 0 ? "+" : ""}{fmt(sideNet)}</b>}
        </p>
      )}
      {!!seat.insurance && <span class="text-[11px] text-white/70">Seguro {fmt(seat.insurance)}</span>}

      <p class={`max-w-full truncate rounded-full px-2.5 py-0.5 text-sm font-medium ${mine ? "bg-[#e3c47d] text-[#1a1408]" : "bg-black/50 text-white"}`}>
        {nick}
      </p>
      {seat.streak >= 2 && (
        <span data-streak={index} class="rounded-full bg-[linear-gradient(90deg,#8c2a22,#c2541c)] px-2 py-0.5 font-display text-sm tracking-wide text-[#fff1d6] shadow-[0_0_12px_rgba(194,84,28,.55)]">
          {seat.streak} seguidas 🔥
        </span>
      )}
      {mine && (
        <button type="button" class="text-xs text-white/50 underline-offset-2 hover:text-white hover:underline"
          onClick={() => {
            const inRound = seat.bet && table.phase !== "idle" && table.phase !== "settled";
            if (inRound && !confirm("Levantar no meio da rodada? Sua mão para agora e o que está apostado continua em jogo.")) return;
            void attempt(() => room.request("casinoStand", {}));
          }}>
          Levantar
        </button>
      )}
    </div>
  );
}

/** A parte de baixo muda com o momento: apostar, jogar a vez, ou só o que está acontecendo. */
function Dock({ room, table, mine, nick }: { room: RoomClient; table: TableView; mine: number; nick(id: string): string }) {
  const seat = mine >= 0 ? table.seats[mine]! : null;
  if (seat && betOpen(table, seat)) return <BetBar room={room} />;
  const myTurn = seat && ((table.phase === "insurance" && seat.bet && seat.insurance === null) || (table.phase === "playing" && table.turn?.seat === mine));
  if (myTurn) return <Actions room={room} table={table} mine={mine} />;
  const turn = table.turn && table.seats[table.turn.seat];
  const text =
    table.phase === "betting" ? (seat ? "Aposta feita. A rodada começa quando todos apostarem ou o tempo acabar." : "Apostas abertas para quem está sentado.")
    : table.phase === "insurance" ? "O dealer mostra um Ás. Esperando quem ainda decide o seguro."
    : table.phase === "playing" && turn ? `Vez de ${nick(turn.account)}.`
    : table.phase === "dealer" ? "O dealer está jogando."
    : "Escolha uma cadeira livre para jogar.";
  return <p class="text-sm text-muted-foreground">{text}</p>;
}
