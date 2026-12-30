import type { Room } from "./room";
import { usage, type Usage } from "./usage";

export { Room } from "./room";
export { Usage } from "./usage";

export interface Env {
  ROOMS: DurableObjectNamespace<Room>;
  USAGE: DurableObjectNamespace<Usage>;
  /** Teto mensal de tráfego de vídeo, em GB. A franquia grátis da Cloudflare é 1000. */
  USAGE_LIMIT_GB?: string;
  /** Dia do mês (1 a 28) em que o ciclo de cobrança da conta recomeça. */
  USAGE_RESET_DAY?: string;
  /** Minutos sem falar até alguém sair sozinho do canal de voz. */
  VOICE_IDLE_MINUTES?: string;
  AUTH_LIMIT: RateLimit;
  LOG_LIMIT: RateLimit;
  MAX_PEERS: string;
  /** Código de convite, pedido para criar uma conta. */
  ROOM_PASSWORD?: string;
  /** Só em desenvolvimento e testes: substitui a ROOM_PASSWORD. Nunca é definida no deploy. */
  DEV_ROOM_PASSWORD?: string;
  /** Usuário que ganha a tag Admin ao se cadastrar ou entrar. */
  ADMIN_USERNAME?: string;
  REALTIME_APP_ID?: string;
  REALTIME_APP_SECRET?: string;
  TURN_KEY_ID?: string;
  TURN_KEY_SECRET?: string;
  /** Chave da API do Klipy, para links do Klipy virarem GIF no chat. Opcional. */
  KLIPY_API_KEY?: string;
  /** Só em desenvolvimento e testes: sapato viciado do Cassino ("A♠,10♥,K♦", na ordem de saída). Nunca é definida no deploy. */
  CASINO_SHOE?: string;
  /** Só em desenvolvimento e testes: prazo da vez no Cassino, em ms. Nunca é definida no deploy. */
  CASINO_TURN_MS?: string;
  /** Só em desenvolvimento: aponta para o SFU local. */
  SFU_URL?: string;
}

const ROUTE = /^\/api\/(register|login|logout|me|room|files|avatars|gif)(?:\/([^/]+))?$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    // Sem código de convite configurado ninguém entra: melhor que publicar aberto sem querer.
    if (!(env.DEV_ROOM_PASSWORD || env.ROOM_PASSWORD) || !env.REALTIME_APP_SECRET) {
      console.error("Faltam ROOM_PASSWORD ou REALTIME_APP_SECRET");
      return fail(503, "O servidor ainda não foi configurado.");
    }
    if (url.pathname === "/api/log" && request.method === "POST") return log(request, env, url);
    if (url.pathname === "/api/usage" && request.method === "GET") return Response.json(await usage(env).status());

    const [, kind, id] = url.pathname.match(ROUTE) ?? [];
    if (!kind) return fail(404, "Não encontrado.");
    const stored = kind === "files" || kind === "avatars";
    if (id && !stored) return fail(404, "Não encontrado.");
    // Ler (o próprio perfil, uma foto, um arquivo) é GET; o resto muda algo e é POST.
    const read = kind === "me" || kind === "gif" || (stored && !!id);
    if (kind === "room") {
      if (request.headers.get("Upgrade") !== "websocket") return fail(426, "Esperava um WebSocket.");
    } else if (request.method !== (read ? "GET" : "POST")) {
      return fail(405, "Método não permitido.");
    }
    // Outros sites não podem agir pela sala (e pela sua franquia) com o cookie do visitante.
    if (!read && URL.parse(request.headers.get("Origin") ?? "")?.host !== url.host) return fail(403, "Origem não permitida.");
    if (kind === "register" || kind === "login") {
      const ip = request.headers.get("CF-Connecting-IP") ?? "local";
      if (!(await env.AUTH_LIMIT.limit({ key: ip })).success) {
        return fail(429, "Muitas tentativas. Espere um minuto e tente de novo.");
      }
    }
    return theRoom(env).fetch(request);
  },
} satisfies ExportedHandler<Env>;

/** A sala única do grupo. */
export const theRoom = (env: Env) => env.ROOMS.get(env.ROOMS.idFromName("grupo"));

/** Relatos do navegador (ver src/client/report.ts): só vão para o log do Worker. */
async function log(request: Request, env: Env, url: URL) {
  if (URL.parse(request.headers.get("Origin") ?? "")?.host !== url.host) return new Response(null, { status: 403 });
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  if (!(await env.LOG_LIMIT.limit({ key: ip })).success) return new Response(null, { status: 429 });
  const text = (await request.text()).slice(0, 4000);
  console.log("cliente", text);
  return new Response(null, { status: 204 });
}

const fail = (status: number, error: string) => Response.json({ error }, { status });
