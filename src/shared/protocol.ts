/** Mensagens trocadas entre o navegador e a sala (Durable Object). */

/** Camada de vídeo: `f` é a qualidade cheia, `h` é a versão leve (simulcast). */
export type Layer = "f" | "h";

export interface ShareInfo {
  /** Muda a cada publicação; quem assiste usa isso para saber que deve reconectar. */
  id: string;
  audio: boolean;
  /** Se existe uma versão leve para escolher. */
  light: boolean;
}

/** Canais de voz de toda sala. */
export const VOICE_CHANNELS = ["Geral", "Partida", "Conversa"] as const;
export type VoiceChannel = (typeof VOICE_CHANNELS)[number];
export const isVoiceChannel = (v: unknown): v is VoiceChannel => VOICE_CHANNELS.includes(v as VoiceChannel);

export interface VoiceInfo {
  /** Muda a cada vez que o microfone é publicado; quem ouve usa isso para reconectar. */
  id: string;
  channel: VoiceChannel;
  muted: boolean;
  deaf: boolean;
}

export interface Peer {
  id: string;
  nick: string;
  share: ShareInfo | null;
  voice: VoiceInfo | null;
  /** Telas que esta pessoa está recebendo: id de quem transmite -> camada. */
  watching: Record<string, Layer>;
}

export interface Requests {
  /** Envia a oferta da transmissão. A tela só aparece para os outros após `live`. */
  publish: { in: { sdp: string; video: string; audio: string | null; light: boolean }; out: { sdp: string } };
  live: { in: {}; out: {} };
  unpublish: { in: {}; out: {} };
  watch: { in: { peer: string; layer: Layer }; out: { sdp: string } };
  answer: { in: { peer: string; sdp: string }; out: {} };
  layer: { in: { peer: string; layer: Layer }; out: {} };
  unwatch: { in: { peer: string }; out: {} };
  /** Entra num canal de voz publicando o microfone. Só aparece para os outros após `voiceLive`. */
  voiceJoin: { in: { channel: VoiceChannel; sdp: string; mid: string }; out: { sdp: string } };
  voiceLive: { in: {}; out: {} };
  voiceState: { in: { muted: boolean; deaf: boolean }; out: {} };
  voiceLeave: { in: {}; out: {} };
  /**
   * Passa a ouvir a voz de alguém do mesmo canal. A sessão de recepção fica com
   * o navegador (a sala não guarda), e volta em `listenAnswer`.
   */
  listen: { in: { peer: string }; out: { sdp: string; session: string } };
  listenAnswer: { in: { session: string; sdp: string }; out: {} };
  /** Bytes de vídeo recebidos desde o último relatório; devolve o total do mês. */
  usage: { in: { bytes: number }; out: UsageStatus };
}

/** Tráfego do mês em bytes. `resets` é a data (AAAA-MM-DD, UTC) em que volta a zero. */
export interface UsageStatus {
  used: number;
  limit: number;
  resets: string;
}
export type Op = keyof Requests;

export type ClientMessage =
  | { t: "hello"; nick: string; token: string }
  | { [K in Op]: { t: "req"; n: number; op: K; args: Requests[K]["in"] } }[Op];

export type ServerMessage =
  | { t: "welcome"; id: string; iceServers: IceServer[]; usage: UsageStatus; voiceIdleMinutes: number }
  | { t: "state"; peers: Peer[] }
  | { t: "res"; n: number; data: unknown }
  | { t: "err"; n: number; error: string };

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Códigos de fechamento do WebSocket que não devem gerar reconexão. */
export const CLOSE_REPLACED = 4001;
export const CLOSE_FULL = 4002;
export const CLOSE_BAD_REQUEST = 4003;
export const CLOSE_BAD_LINK = 4004;

export const NICK_MAX = 24;
export const ROOM_ID = /^[a-z0-9]{24}$/;

export function cleanNick(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // \p{C} remove caracteres de controle e invisíveis usados para nicks "vazios".
  const clean = raw.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim();
  return [...clean].slice(0, NICK_MAX).join("");
}

export const isLayer = (v: unknown): v is Layer => v === "f" || v === "h";
