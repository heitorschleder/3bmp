/** Período de cobrança que contém `now`: começa no dia `resetDay` (UTC) de cada mês. */
export function period(now: Date, resetDay: number) {
  const day = Math.min(28, Math.max(1, Math.trunc(resetDay) || 1));
  const month = now.getUTCMonth() - (now.getUTCDate() >= day ? 0 : 1);
  const at = (m: number) => new Date(Date.UTC(now.getUTCFullYear(), m, day)).toISOString().slice(0, 10);
  return { start: at(month), next: at(month + 1) };
}
