import { useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CASINO } from "../../shared/blackjack";
import type { RoomClient } from "../room";
import { useRolling } from "./motion";

/** Números como no Brasil (1.350), com o sinal de menos de verdade (−3.000). */
export const fmt = (n: number) => n.toLocaleString("pt-BR").replace("-", "−");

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
  return row ?? { account: me, chips: CASINO.start, debt: 0, loans: 0, best: 0, balance: CASINO.start };
}

/** Banca: fichas, dívida e saldo, com empréstimo e pagamento de 1.000 em 1.000. */
export function Bank({ room }: { room: RoomClient }) {
  const wallet = walletOf(room);
  const [busy, setBusy] = useState(false);
  // Fichas e saldo rolam como contador quando mudam.
  const chips = useRolling<HTMLElement>(wallet.chips, fmt);
  const balance = useRolling<HTMLSpanElement>(wallet.balance, fmt);
  const run = async (op: "casinoLoan" | "casinoRepay") => {
    setBusy(true);
    await attempt(() => room.request(op, {}));
    setBusy(false);
  };
  return (
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <div role="status" aria-label="Banca" class="flex items-baseline gap-3 tabular-nums">
        <span class={`font-display text-2xl font-semibold tracking-wide ${wallet.balance < 0 ? "text-[#e0796f]" : "text-[#e3c47d]"}`}>
          Saldo: <span ref={balance} />
        </span>
        <span class="text-xs text-muted-foreground">Fichas <b ref={chips} class="font-display text-base font-semibold text-foreground" /></span>
        {wallet.debt > 0 && (
          <span class="text-xs text-muted-foreground">Dívida <b class="font-display text-base font-semibold text-[#e0796f]">{fmt(wallet.debt)}</b></span>
        )}
      </div>
      <div class="flex gap-1">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => run("casinoLoan")}>Pedir {fmt(CASINO.loan)}</Button>
        <Button size="sm" variant="ghost" disabled={busy || wallet.debt === 0 || wallet.chips < CASINO.loan} onClick={() => run("casinoRepay")}>Pagar {fmt(CASINO.loan)}</Button>
      </div>
    </div>
  );
}
