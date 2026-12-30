/** Mensagens trocadas entre o navegador e a sala (Durable Object). */

import type { Card, PairKind, ThreeKind } from "./blackjack";

/** Camada de vídeo: `f` é a qualidade cheia, `h` é a versão leve (simulcast). */
export type Layer = "f" | "h";

export interface ShareInfo {
  /** Muda a cada publicação; quem assiste usa isso para saber que deve reconectar. */
  id: string;
  audio: boolean;
  /** Se existe uma versão leve para escolher. */
  light: boolean;
}

/** Nome da sala da prisão, que fica embaixo dos canais de voz. */
export const JAIL = "Prisão";
/** Depois desse tempo preso, a pessoa pode sair sozinha entrando num canal de voz. */
export const JAIL_MIN_MS = 15_000;

/** Canais de voz de toda sala. */
export const VOICE_CHANNELS = ["Geral", "Partida", "Partida 2", "Partida 3", "Conversa"] as const;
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
/** Conversa privada entre duas contas: `dm:<id menor>:<id maior>`. Só as duas recebem. */
export type DmChannel = `dm:${string}:${string}`;
export type ChatChannel = (typeof CHAT_CHANNELS)[number] | DmChannel;
const DM = /^dm:([a-f0-9]{12}):([a-f0-9]{12})$/;
export const isDm = (v: unknown): v is DmChannel => {
  const m = typeof v === "string" ? v.match(DM) : null;
  return !!m && m[1]! < m[2]!;
};
export const isChatChannel = (v: unknown): v is ChatChannel =>
  CHAT_CHANNELS.includes(v as (typeof CHAT_CHANNELS)[number]) || isDm(v);
/** O canal da conversa privada entre duas contas. */
export const dmChannel = (a: string, b: string): DmChannel => (a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`);
/** As duas contas de uma conversa privada. */
export const dmMembers = (c: DmChannel) => c.slice(3).split(":") as [string, string];
/** Com quem `me` conversa nesse canal privado. */
export const dmOther = (c: DmChannel, me: string) => dmMembers(c).find((id) => id !== me) ?? me;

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

/** Uma reação: o emoji e as contas de quem reagiu, na ordem. */
export interface Reaction {
  emoji: string;
  by: string[];
}

export interface ChatMessage {
  id: number;
  channel: ChatChannel;
  /** Conta de quem escreveu (o mesmo de `Peer.id`). */
  author: string;
  /** Apelido e foto na hora em que escreveu; a tela prefere os atuais da conta. */
  nick: string;
  avatar: string | null;
  reactions: Reaction[];
  text: string;
  file: ChatFile | null;
  /** Milissegundos desde 1970. */
  at: number;
  /** Quando foi editada pela última vez, ou null. */
  edited: number | null;
}

/** Foto de perfil: hash do conteúdo, servida em /api/avatars/:hash. */
export const AVATAR_ID = /^[a-f0-9]{24}$/;
export const AVATAR_MAX = 256 * 1024;
export const AVATAR_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/**
 * Etiqueta com nome e cor. Sem poderes, qualquer pessoa cria e põe em alguém;
 * com poderes (ver powers.ts) é um cargo. A tag `fixed` é a Admin.
 */
export interface Tag {
  id: number;
  name: string;
  /** Cor no formato #rrggbb. */
  color: string;
  perms: number;
  fixed: boolean;
}
export const TAG_NAME_MAX = 20;
export const TAGS_MAX = 40;
export const TAG_COLOR = /^#[0-9a-f]{6}$/;

/** Conta de alguém do grupo. O `id` é o mesmo de `Peer.id` e do autor das mensagens. */
export interface Account {
  id: string;
  username: string;
  nick: string;
  avatar: string | null;
  /** Silenciada pela moderação: ninguém ouve o microfone dela. */
  silenced: boolean;
  /** Na prisão: sem canal de voz e sem começar a compartilhar a tela (quem já compartilhava continua). */
  jailed: boolean;
  /** Quantas vezes já foi mandada para a prisão. */
  jailCount: number;
  /** Presa: a partir de quando (ms desde 1970) pode sair sozinha entrando num canal de voz. 0 se solta. */
  jailedUntil: number;
}
export const USERNAME = /^[a-z0-9_.-]{3,20}$/;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;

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
  /** Id da conta. */
  id: string;
  nick: string;
  avatar: string | null;
  silenced: boolean;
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
  /** Escreve no chat. `file` é o id devolvido pelo envio do arquivo (POST /api/files). */
  say: { in: { channel: ChatChannel; text: string; file: string | null; w: number; h: number; name: string }; out: {} };
  /** Apaga uma mensagem (sua, ou de outro com o poder de apagar). */
  unsay: { in: { id: number }; out: {} };
  /** Edita o texto de uma mensagem (sua, ou de outro com o poder de editar). */
  edit: { in: { id: number; text: string }; out: {} };
  /** Liga ou desliga a minha reação com esse emoji. */
  react: { in: { id: number; emoji: string }; out: {} };
  /** Troca o apelido e/ou a foto (hash devolvido pelo envio em POST /api/avatars). */
  profile: { in: { nick?: string; avatar?: string | null }; out: {} };
  /** Troca o apelido de outra conta (poder de gerenciar contas). */
  rename: { in: { account: string; nick: string }; out: {} };
  /** Troca a própria senha. */
  password: { in: { current: string; next: string }; out: {} };
  tagCreate: { in: { name: string; color: string; perms: number }; out: { id: number } };
  tagUpdate: { in: { id: number; name: string; color: string; perms: number }; out: {} };
  tagDelete: { in: { id: number }; out: {} };
  /** Põe ou tira a tag da conta. */
  tagSet: { in: { account: string; tag: number; on: boolean }; out: {} };
  /** Manda um aviso para o banner. Devolve quando a pessoa pode mandar o próximo. */
  bannerPost: { in: { text: string }; out: { next: number } };
  /** Derruba o aviso que está no ar. */
  bannerDrop: { in: {}; out: {} };
  /** Moderação. */
  kick: { in: { account: string }; out: {} };
  move: { in: { account: string; channel: VoiceChannel | null }; out: {} };
  /** Manda para a prisão (on) ou solta; soltando com `channel`, a pessoa volta direto para esse canal de voz. Usa o poder Mover pessoas. */
  jail: { in: { account: string; on: boolean; channel?: VoiceChannel }; out: {} };
  silence: { in: { account: string; on: boolean }; out: {} };
  resetPassword: { in: { account: string }; out: { password: string } };
  removeAccount: { in: { account: string }; out: {} };
  /** Busca no texto das mensagens que a pessoa pode ver (canais e as próprias conversas privadas), da mais nova para a mais antiga. */
  search: { in: { q: string }; out: { messages: ChatMessage[] } };
  /** Mensagens mais antigas que `before`, da mais antiga para a mais nova. */
  history: { in: { channel: ChatChannel; before: number }; out: { messages: ChatMessage[]; more: boolean } };
  /** Bytes de vídeo recebidos desde o último relatório; devolve o total do mês. */
  usage: { in: { bytes: number }; out: UsageStatus };
  /** Cassino: senta numa cadeira (0 a 6) ou levanta (no meio da rodada, sai no pagamento). */
  casinoSit: { in: { seat: number }; out: {} };
  casinoStand: { in: {}; out: {} };
  /** Aposta principal e laterais (Perfect Pairs e 21+3; 0 para não apostar). */
  /** `allIn`: aposta todas as fichas na principal (passa do limite da mesa); `main` e as laterais são ignorados. */
  casinoBet: { in: { main: number; pairs: number; three: number; allIn?: boolean }; out: {} };
  casinoInsurance: { in: { take: boolean }; out: {} };
  casinoAct: { in: { action: Action }; out: {} };
  /** Pede 1.000 fichas emprestadas, ou paga 1.000 da dívida. */
  casinoLoan: { in: {}; out: {} };
  casinoRepay: { in: { all?: boolean }; out: {} };
  /** Zera a dívida de alguém. Poder Gerenciar cassino. */
  casinoForgive: { in: { account: string }; out: {} };
  /** Nova temporada: na hora, ou ao fim da rodada em andamento. Poder Gerenciar cassino. */
  casinoSeason: { in: {}; out: {} };
  /** Campeões e PASPALHOs das temporadas que acabaram, da mais nova para a mais antiga. */
  casinoHall: { in: {}; out: { hall: HallEntry[] } };
}

/** Tráfego do mês em bytes. `resets` é a data (AAAA-MM-DD, UTC) em que volta a zero. */
export interface UsageStatus {
  used: number;
  limit: number;
  resets: string;
}
/** Carteira do Cassino na temporada atual. `best`: maior prêmio líquido numa mão. */
export interface Wallet {
  account: string;
  chips: number;
  debt: number;
  loans: number;
  best: number;
  /** Instante (ms) do último empréstimo, 0 se nunca pegou: um por dia. */
  lastLoan: number;
}

/** `balance` são os pontos: fichas menos dívida menos as fichas do começo. `richest` e `paspalho` são ids de conta. */
export interface Ranking {
  season: number;
  rows: (Wallet & { balance: number })[];
  richest: string | null;
  paspalho: string | null;
}

/** Como uma temporada terminou. `ended` é o instante em ms. */
export interface HallEntry {
  season: number;
  ended: number;
  champion: { account: string; nick: string; balance: number } | null;
  paspalho: { account: string; nick: string; balance: number } | null;
  /** Os 3 primeiros, do mais rico para baixo. */
  top: { account: string; nick: string; balance: number }[];
  /** Os 3 últimos, do mais pobre para cima, sem repetir quem está em `top`. */
  bottom: { account: string; nick: string; balance: number }[];
}

/** Fases da mesa do Cassino. */
export type Phase = "idle" | "betting" | "insurance" | "playing" | "dealer" | "settled";
export type Action = "hit" | "stand" | "double" | "split";

/** Uma mão na mesa. `bet` já inclui a dobra; `paid` é o que voltou para a pessoa no pagamento. */
export interface PublicHand {
  cards: Card[];
  bet: number;
  doubled: boolean;
  done: boolean;
  result?: "win" | "lose" | "push" | "blackjack" | "bust";
  paid?: number;
}

/**
 * Uma cadeira ocupada. `bet` é null para quem ficou de fora da rodada. `active` é a mão da vez.
 * `insurance`: null sem decisão, 0 recusado, e o valor pago quando aceito.
 */
export interface PublicSeat {
  account: string;
  bet: { main: number; pairs: number; three: number } | null;
  hands: PublicHand[];
  active: number | null;
  insurance: number | null;
  side?: { pairs?: PairKind; three?: ThreeKind; paid: number };
  streak: number;
}

/** O que todo mundo vê da mesa. A carta virada do dealer é null até a revelação. */
export interface TableView {
  phase: Phase;
  seats: (PublicSeat | null)[];
  dealer: { cards: (Card | null)[]; total: number | null };
  turn: { seat: number; hand: number } | null;
  deadline: number | null;
  shuffled: boolean;
  round: number;
}

export type Op = keyof Requests;

export type ClientMessage =
  | { t: "hello" }
  | { [K in Op]: { t: "req"; n: number; op: K; args: Requests[K]["in"] } }[Op];

export type ServerMessage =
  | { t: "welcome"; id: string; iceServers: IceServer[]; usage: UsageStatus; voiceIdleMinutes: number }
  /** Todas as contas, com e sem login. */
  | { t: "accounts"; accounts: Account[] }
  | { t: "state"; peers: Peer[] }
  /** Ao entrar, as últimas mensagens de cada canal (`replace`); depois, cada mensagem nova. */
  | { t: "chat"; messages: ChatMessage[]; replace?: boolean; more?: ChatChannel[] }
  | { t: "unchat"; id: number }
  | { t: "edit"; id: number; text: string; edited: number }
  /** A moderação mudou você de canal de voz (null: tirou do canal). */
  /** `jail`: foi para a prisão; `released`: saiu dela (com `channel`, entra nesse canal). */
  | { t: "moved"; channel: VoiceChannel | null; jail?: boolean; released?: boolean }
  | { t: "react"; id: number; reactions: Reaction[] }
  /** Tags da sala e de quem é cada uma (chave: id da conta). */
  | { t: "tags"; tags: Tag[]; assigned: Record<string, number[]> }
  | { t: "banner"; banner: Banner }
  /** A mesa do Cassino e o ranking: ao entrar e depois de cada mudança. */
  | { t: "casino"; table: TableView; ranking: Ranking }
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
/** Tirado da sala pela moderação. */
export const CLOSE_KICKED = 4005;
export const CLOSE_REMOVED = 4006;
/** Sem sessão válida (saiu, senha trocada, sessão vencida). */
export const CLOSE_SIGNED_OUT = 4007;

export const NICK_MAX = 24;

export function cleanNick(raw: unknown): string {
  if (typeof raw !== "string") return "";
  // \p{C} remove caracteres de controle e invisíveis usados para nicks "vazios".
  const clean = raw.replace(/\p{C}/gu, "").replace(/\s+/g, " ").trim();
  return [...clean].slice(0, NICK_MAX).join("");
}

export const isLayer = (v: unknown): v is Layer => v === "f" || v === "h";
