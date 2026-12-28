import { CLOSE_BAD_LINK, ROOM_ID } from "../shared/protocol";
import { createRoomId, isRoomId, same, type Keys } from "./access";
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
  CREATE_LIMIT: RateLimit;
  LOG_LIMIT: RateLimit;
  MAX_PEERS: string;
  ROOM_PASSWORD?: string;
  /** Só em desenvolvimento e testes: substitui a ROOM_PASSWORD. Nunca é definida no deploy. */
  DEV_ROOM_PASSWORD?: string;
  REALTIME_APP_ID?: string;
  REALTIME_APP_SECRET?: string;
  TURN_KEY_ID?: string;
  TURN_KEY_SECRET?: string;
  /** Só em desenvolvimento: aponta para o SFU local. */
  SFU_URL?: string;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const password = env.DEV_ROOM_PASSWORD || env.ROOM_PASSWORD;
    const secret = env.REALTIME_APP_SECRET;
    // Sem senha configurada ninguém entra: melhor que publicar aberto sem querer.
    if (!password || !secret) {
      console.error("Faltam ROOM_PASSWORD ou REALTIME_APP_SECRET");
      return fail(503, "O servidor ainda não foi configurado.");
    }
    const keys = { password, secret };
    if (url.pathname === "/api/rooms" && request.method === "POST") return create(request, env, keys);
    if (url.pathname === "/api/log" && request.method === "POST") return log(request, env, url);
    if (url.pathname === "/api/usage" && request.method === "GET") return Response.json(await usage(env).status());

    const [, id, files] = url.pathname.match(/^\/api\/rooms\/([^/]+)(\/(?:files|avatars)(?:\/[^/]+)?)?$/) ?? [];
    if (!id || !ROOM_ID.test(id)) return fail(404, "Não encontrado.");
    if (files) return file(request, env, keys, id, url);
    if (request.headers.get("Upgrade") !== "websocket") return fail(426, "Esperava um WebSocket.");
    // Outros sites não podem usar a sala (e a sua franquia) pelo navegador do visitante.
    const origin = request.headers.get("Origin");
    if (!origin || URL.parse(origin)?.host !== url.host) return fail(403, "Origem não permitida.");
    if (!(await isRoomId(id, keys))) return refuse();
    return env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(request);
  },
} satisfies ExportedHandler<Env>;

/**
 * Arquivos do chat. Ler só exige o link da sala (é o que a tag <img> consegue
 * mandar); enviar exige também estar na sala.
 */
async function file(request: Request, env: Env, keys: Keys, id: string, url: URL) {
  const upload = /\/(files|avatars)$/.test(url.pathname);
  if (upload ? request.method !== "POST" : request.method !== "GET") return fail(405, "Método não permitido.");
  if (upload && URL.parse(request.headers.get("Origin") ?? "")?.host !== url.host) return fail(403, "Origem não permitida.");
  if (!(await isRoomId(id, keys))) return fail(404, "Não encontrado.");
  return env.ROOMS.get(env.ROOMS.idFromName(id)).fetch(request);
}

async function create(request: Request, env: Env, keys: Keys) {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  if (!(await env.CREATE_LIMIT.limit({ key: ip })).success) {
    return fail(429, "Muitas tentativas. Espere um minuto e tente de novo.");
  }
  const body = (await request.json().catch(() => null)) as { password?: unknown } | null;
  if (typeof body?.password !== "string" || !(await same(body.password, keys.password))) {
    return fail(401, "Senha incorreta.");
  }
  return Response.json({ id: await createRoomId(keys) });
}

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

/** O navegador esconde o status HTTP de um WebSocket recusado; o código de fechamento ele mostra. */
function refuse() {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(CLOSE_BAD_LINK, "link inválido");
  return new Response(null, { status: 101, webSocket: client });
}
