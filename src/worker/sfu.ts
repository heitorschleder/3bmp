import type { Env } from "./index";
import type { IceServer, Layer } from "../shared/protocol";

const DEFAULT_URL = "https://rtc.live.cloudflare.com/v1";
const STUN: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];

interface Description { type: "offer" | "answer"; sdp: string }
interface TracksResponse {
  errorCode?: string;
  errorDescription?: string;
  sessionDescription?: Description;
  tracks?: { mid?: string; trackName?: string; errorCode?: string; errorDescription?: string }[];
}

/**
 * Único ponto do projeto que conhece a API da Cloudflare Realtime.
 * Para trocar de SFU, basta reimplementar estes métodos.
 */
export class Sfu {
  constructor(private env: Env) {}

  /** Publica as tracks da oferta numa sessão nova. */
  async publish(sdp: string, tracks: { mid: string; trackName: string }[]) {
    const session = await this.newSession();
    const res = await this.call<TracksResponse>("POST", `/sessions/${session}/tracks/new`, {
      sessionDescription: { type: "offer", sdp },
      tracks: tracks.map((t) => ({ location: "local", ...t })),
    });
    return { session, sdp: this.description(res) };
  }

  /** Abre uma sessão de recepção e devolve a oferta que o navegador deve responder. */
  async pull(from: string, trackNames: string[], layer: Layer | null) {
    const session = await this.newSession();
    const res = await this.call<TracksResponse>("POST", `/sessions/${session}/tracks/new`, {
      tracks: trackNames.map((trackName) => ({
        location: "remote",
        sessionId: from,
        trackName,
        ...(layer && trackName === "video" ? { simulcast: simulcast(layer) } : {}),
      })),
    });
    const mid = res.tracks?.find((t) => t.trackName === "video")?.mid ?? "0";
    return { session, mid, sdp: this.description(res) };
  }

  async answer(session: string, sdp: string) {
    await this.call("PUT", `/sessions/${session}/renegotiate`, {
      sessionDescription: { type: "answer", sdp },
    });
  }

  async setLayer(session: string, mid: string, layer: Layer) {
    await this.call("PUT", `/sessions/${session}/tracks/update`, {
      tracks: [{ mid, simulcast: simulcast(layer) }],
    });
  }

  async iceServers(): Promise<IceServer[]> {
    const { TURN_KEY_ID, TURN_KEY_SECRET } = this.env;
    if (this.env.SFU_URL) return [];
    if (!TURN_KEY_ID || !TURN_KEY_SECRET) return STUN;
    try {
      const res = await fetch(
        `${DEFAULT_URL}/turn/keys/${TURN_KEY_ID}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${TURN_KEY_SECRET}`, "Content-Type": "application/json" },
          body: JSON.stringify({ ttl: 86400 }),
        },
      );
      if (!res.ok) throw new Error(`TURN ${res.status}`);
      return ((await res.json()) as { iceServers: IceServer[] }).iceServers;
    } catch (e) {
      console.error("Falha ao gerar credenciais TURN; seguindo só com STUN", e);
      return STUN;
    }
  }

  private async newSession() {
    const { sessionId } = await this.call<{ sessionId?: string }>("POST", "/sessions/new");
    if (!sessionId) throw new Error("O SFU não devolveu uma sessão");
    return sessionId;
  }

  private description(res: TracksResponse) {
    const failed = res.tracks?.find((t) => t.errorCode);
    if (failed) throw new Error(`SFU: ${failed.errorCode} ${failed.errorDescription ?? ""}`);
    if (!res.sessionDescription) throw new Error("O SFU não devolveu um SDP");
    return res.sessionDescription.sdp;
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const { REALTIME_APP_ID: app, REALTIME_APP_SECRET: secret } = this.env;
    if (!app || !secret) throw new Error("Faltam REALTIME_APP_ID e REALTIME_APP_SECRET no servidor");
    const res = await fetch(`${this.env.SFU_URL || DEFAULT_URL}/apps/${app}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${secret}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as T & TracksResponse;
    if (!res.ok || data.errorCode) {
      throw new Error(`SFU ${res.status}: ${data.errorDescription ?? data.errorCode ?? path}`);
    }
    return data;
  }
}

// Em ordem alfabética "f" vem antes de "h", então a camada cheia tem prioridade
// e assume quando a preferida não está sendo enviada.
const simulcast = (preferredRid: Layer) => ({
  preferredRid,
  priorityOrdering: "asciibetical",
  ridNotAvailable: "asciibetical",
});
