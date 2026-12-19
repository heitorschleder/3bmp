/**
 * Conta ao servidor o que aconteceu no navegador ao compartilhar ou assistir.
 * Aparece nos logs do Worker (`wrangler tail`) e serve para diagnosticar
 * problemas que só acontecem no computador de alguém.
 */
export function report(event: string, data: Record<string, unknown> = {}) {
  try {
    const body = JSON.stringify({ event, ...data, ua: navigator.userAgent }).slice(0, 4000);
    void fetch("/api/log", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body })
      .catch(() => {});
  } catch {
    // Relatar nunca pode quebrar a página.
  }
}

export const describe = (e: unknown) =>
  e instanceof Error ? { name: e.name, message: e.message } : { name: typeof e, message: String(e) };

addEventListener("error", (e) => report("js-error", { message: e.message, at: `${e.filename}:${e.lineno}` }));
addEventListener("unhandledrejection", (e) => report("js-rejection", describe(e.reason)));
