import { useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CASINO } from "../../shared/blackjack";
import type { RoomClient } from "../room";
import { useRolling } from "./motion";

/** Números como no Brasil (1.350), com o sinal de menos de verdade (−3.000). */
export const fmt = (n: number) => n.toLocaleString("pt-BR").replace("-", "−");

/** Pontos com sinal: +350, 0, −50. */
export const pts = (n: number) => (n > 0 ? `+${fmt(n)}` : fmt(n));

/** Roda um pedido da mesa e mostra o erro do servidor, se houver. */
export async function attempt(what: () => Promise<unknown>) {
  try {
    await what();
    return true;
  } catch (e) {
    toast.error(e instanceof Error ? e.message : "Não deu certo");
    return false;
  }
}

/** A carteira de quem está vendo: quem nunca jogou ainda não tem linha e começa com 1.000. */
export function walletOf(room: RoomClient) {
  const me = room.me.value;
  const row = room.ranking.value?.rows.find((r) => r.account === me);
  return row ?? { account: me, chips: CASINO.start, debt: 0, loans: 0, best: 0, lastLoan: 0, balance: 0 };
}

/** O mesmo dia do servidor: horário de Brasília (UTC−3). */
const day = (ms: number) => Math.floor((ms - 3 * 3_600_000) / 86_400_000);

/** Banca: pontos, fichas e dívida, com empréstimo e pagamento de 1.000 em 1.000. */
export function Bank({ room }: { room: RoomClient }) {
  const wallet = walletOf(room);
  const [busy, setBusy] = useState(false);
  // Fichas e saldo rolam como contador quando mudam.
  const chips = useRolling<HTMLElement>(wallet.chips, fmt);
  const balance = useRolling<HTMLSpanElement>(wallet.balance, pts);
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    await attempt(what);
    setBusy(false);
  };
  // Um empréstimo por dia.
  const loanedToday = wallet.lastLoan > 0 && day(wallet.lastLoan) === day(Date.now());
  return (
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div role="status" aria-label="Banca" class="flex items-baseline gap-3 tabular-nums">
        <span class={`font-display text-2xl font-semibold tracking-wide ${wallet.balance < 0 ? "text-[#e0796f]" : "text-[#e3c47d]"}`}>
          Pontos: <span ref={balance} />
        </span>
        <span class="text-xs text-muted-foreground">Fichas <b ref={chips} class="font-display text-base font-semibold text-foreground" /></span>
        {wallet.debt > 0 && (
          <span class="text-xs text-muted-foreground">Dívida <b class="font-display text-base font-semibold text-[#e0796f]">{fmt(wallet.debt)}</b></span>
        )}
      </div>
      <div class="flex gap-1">
        <Button size="sm" variant="secondary" disabled={busy || loanedToday}
          title={loanedToday ? "Só um empréstimo por dia. Amanhã tem mais." : "Um empréstimo por dia"}
          onClick={() => run(() => room.request("casinoLoan", {}))}>
          {loanedToday ? "Empréstimo amanhã" : `Pedir ${fmt(CASINO.loan)}`}
        </Button>
        {wallet.debt > 0 && (
          <>
            <Button size="sm" variant="ghost" disabled={busy || wallet.chips < Math.min(wallet.debt, CASINO.loan)}
              onClick={() => run(() => room.request("casinoRepay", {}))}>Pagar {fmt(Math.min(wallet.debt, CASINO.loan))}</Button>
            {wallet.debt > CASINO.loan && (
              <Button size="sm" variant="ghost" disabled={busy || wallet.chips < wallet.debt}
                title={wallet.chips < wallet.debt ? `Faltam ${fmt(wallet.debt - wallet.chips)} fichas` : undefined}
                onClick={() => {
                  if (confirm(`Quitar a dívida toda (${fmt(wallet.debt)})?`)) void run(() => room.request("casinoRepay", { all: true }));
                }}>Quitar tudo ({fmt(wallet.debt)})</Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
