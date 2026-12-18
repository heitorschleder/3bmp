import { DurableObject } from "cloudflare:workers";
import type { UsageStatus } from "../shared/protocol";
import type { Env } from "./index";
import { period } from "./period";

const GB = 1e9;
/**
 * O navegador conta só o que chegou nele. A Cloudflare cobra também cabeçalhos
 * de rede, retransmissões e o último minuto de quem fechou a aba sem avisar.
 */
const OVERHEAD = 1.1;
/** Um relatório por minuto nunca passa disso, nem com 12 telas em 1440p. */
const MAX_REPORT = 2 * GB;

export function usageLimit(env: Env) {
  const gb = Number(env.USAGE_LIMIT_GB);
  return (env.USAGE_LIMIT_GB && gb >= 0 ? gb : 900) * GB;
}

/** Tráfego de vídeo do mês, somado a partir do que cada navegador recebeu. Existe uma só instância. */
export class Usage extends DurableObject<Env> {
  async add(bytes: number): Promise<UsageStatus> {
    const { start, used } = await this.read();
    if (Number.isFinite(bytes) && bytes > 0) {
      await this.ctx.storage.put("month", { start, used: used + Math.min(bytes, MAX_REPORT) * OVERHEAD });
    }
    return this.status();
  }

  async status(): Promise<UsageStatus> {
    const { used, next } = await this.read();
    return { used: Math.round(used), limit: usageLimit(this.env), resets: next };
  }

  private async read() {
    const { start, next } = period(new Date(), Number(this.env.USAGE_RESET_DAY));
    const saved = await this.ctx.storage.get<{ start: string; used: number }>("month");
    return { start, next, used: saved?.start === start ? saved.used : 0 };
  }
}

export const usage = (env: Env) => env.USAGE.get(env.USAGE.idFromName("global"));
