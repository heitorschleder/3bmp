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

/**
 * Canais de texto: um canal só de texto e um chat para cada canal de voz.
 * A chave do chat de um canal de voz é o próprio nome do canal.
 */
export const TEXT_CHANNEL = "bate-papo";
export const CHAT_CHANNELS = [TEXT_CHANNEL, ...VOICE_CHANNELS] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];
export const isChatChannel = (v: unknown): v is ChatChannel => CHAT_CHANNELS.includes(v as ChatChannel);

export const CHAT_TEXT_MAX = 2000;
/** Tamanho máximo de um arquivo enviado no chat. */
export const FILE_MAX = 10 * 1024 * 1024;
export const FILE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "video/mp4", "video/webm"] as const;
export type FileType = (typeof FILE_TYPES)[number];
export const isFileType = (v: unknown): v is FileType => FILE_TYPES.includes(v as FileType);
export const FILE_ID = /^[a-f0-9]{24}$/;

export interface ChatFile {
  id: string;
  type: FileType;
  name: string;
  /** Dimensões da imagem ou do vídeo, para reservar o espaço antes de carregar. */
  w: number;
  h: number;
}

/** Uma reação: o emoji e os nicknames de quem reagiu, na ordem. */
export interface Reaction {
  emoji: string;
  by: string[];
}

export interface ChatMessage {
  id: number;
  channel: ChatChannel;
  /** Id público de quem escreveu (o mesmo de `Peer.id`). */
  author: string;
  nick: string;
  /** Foto de perfil de quem escreveu, na hora em que escreveu. */
  avatar: string | null;
  reactions: Reaction[];
  text: string;
  file: ChatFile | null;
  /** Milissegundos desde 1970. */
  at: number;
}

/** Foto de perfil: hash do conteúdo, servida em /api/rooms/:sala/avatars/:hash. */
export const AVATAR_ID = /^[a-f0-9]{24}$/;
export const AVATAR_MAX = 256 * 1024;
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** Etiqueta com nome e cor que qualquer pessoa da sala pode pôr em alguém. */
export interface Tag {
  id: number;
  name: string;
  /** Cor no formato #rrggbb. */
  color: string;
}
export const TAG_NAME_MAX = 20;
export const TAGS_MAX = 40;
export const TAG_COLOR = /^#[0-9a-f]{6}$/;
/** Tags são por nickname (sem diferenciar maiúsculas), que é o que se mantém entre uma visita e outra. */
export const nickKey = (nick: string) => nick.toLowerCase();

/** Aviso no topo da sala. Cada pessoa manda um a cada `BANNER_COOLDOWN_MS`, e eles entram numa fila. */
export interface Banner {
  current: { id: number; nick: string; avatar: string | null; text: string; until: number } | null;
  /** Quantos esperam na fila depois do atual. */
  queued: number;
}
export const BANNER_TEXT_MAX = 140;
export const BANNER_SHOW_MS = 30_000;
export const BANNER_COOLDOWN_MS = 10 * 60_000;

/** Emoji de reação: um só, com variações de tom de pele, bandeiras e sequências. */
export function isEmoji(v: unknown): v is string {
  return typeof v === "string" && v.length <= 32 && /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Component}|\u{FE0F}|\u{200D})+$/u.test(v)
    && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(v);
}

export interface Peer {
  id: string;
  nick: string;
  avatar: string | null;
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
  /** Escreve no chat. `file` é o id devolvido pelo envio do arquivo (POST /api/rooms/:sala/files). */
  say: { in: { channel: ChatChannel; text: string; file: string | null; w: number; h: number; name: string }; out: {} };
  /** Apaga uma mensagem sua. */
  unsay: { in: { id: number }; out: {} };
  /** Liga ou desliga a minha reação com esse emoji. */
  react: { in: { id: number; emoji: string }; out: {} };
  /** Troca a foto de perfil (hash devolvido pelo envio em POST /api/rooms/:sala/avatars). */
  profile: { in: { avatar: string | null }; out: {} };
  tagCreate: { in: { name: string; color: string }; out: { id: number } };
  tagDelete: { in: { id: number }; out: {} };
  /** Põe ou tira a tag do nickname. */
  tagSet: { in: { nick: string; tag: number; on: boolean }; out: {} };
  /** Manda um aviso para o banner. Devolve quando a pessoa pode mandar o próximo. */
  bannerPost: { in: { text: string }; out: { next: number } };
  /** Mensagens mais antigas que `before`, da mais antiga para a mais nova. */
  history: { in: { channel: ChatChannel; before: number }; out: { messages: ChatMessage[]; more: boolean } };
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
  /** Ao entrar, as últimas mensagens de cada canal (`replace`); depois, cada mensagem nova. */
  | { t: "chat"; messages: ChatMessage[]; replace?: boolean; more?: ChatChannel[] }
  | { t: "unchat"; id: number }
  | { t: "react"; id: number; reactions: Reaction[] }
  /** Tags da sala e de quem é cada uma (chave: `nickKey`). */
  | { t: "tags"; tags: Tag[]; assigned: Record<string, number[]> }
  | { t: "banner"; banner: Banner }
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
