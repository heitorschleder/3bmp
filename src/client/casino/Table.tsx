import type { Phase } from "../../shared/protocol";
import type { RoomClient } from "../room";

const PHASES: Record<Phase, string> = {
  idle: "Esperando jogadores", betting: "Apostas abertas", insurance: "Seguro",
  playing: "Em jogo", dealer: "Vez do dealer", settled: "Pagamento",
};

/** Mesa provisória: a fase e quem está em cada cadeira, só em texto. */
export default function Table({ room }: { room: RoomClient }) {
  const table = room.casino.value;
  return (
    <section aria-label="Mesa de blackjack" class="min-h-0 flex-1 overflow-y-auto p-4">
      {table && (
        <>
          <p class="pb-2 font-medium">{PHASES[table.phase]}</p>
          <ul class="text-sm text-muted-foreground">
            {table.seats.map((seat, i) => (
              <li key={i}>Cadeira {i + 1}: {seat ? (room.accountOf(seat.account)?.nick ?? "Conta removida") : "livre"}</li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
