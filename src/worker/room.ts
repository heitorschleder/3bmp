import { DurableObject } from "cloudflare:workers";
import {
  AVATAR_ID, AVATAR_MAX, CLOSE_BAD_REQUEST, CLOSE_FULL, CLOSE_REPLACED, FILE_ID, FILE_MAX, cleanNick, isEmoji, isChatChannel, isFileType, isLayer, isVoiceChannel,
  type ClientMessage, type Layer, type Op, type Peer, type Requests, type ServerMessage, type ShareInfo, type VoiceInfo,
} from "../shared/protocol";
import { Chat } from "./chat";
import type { Env } from "./index";
import { People } from "./people";
import { Sfu } from "./sfu";
import { usage } from "./usage";

interface Share extends ShareInfo { session: string; live: boolean }
interface Watch { session: string; mid: string; share: string; layer: Layer }
interface Voice extends VoiceInfo { session: string; live: boolean }
interface Member {
  id: string; nick: string; share: Share | null; watches: Record<string, Watch>; voice?: Voice | null; avatar?: string | null;
}

const MAX_MESSAGE = 64 * 1024;
const MAX_WATCHES = 12;

/**
 * Uma sala. Quem está nela e o que transmite fica anexado aos próprios
 * WebSockets, e a sala hiberna entre mensagens. Só o chat vai para o disco.
 */
export class Room extends DurableObject<Env> {
  private sfu = new Sfu(this.env);
  private chat: Chat;
  private people: People;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.chat = new Chat(ctx.storage.sql);
    this.people = new People(ctx.storage.sql);
  }

  /** O aviso do banner acabou: passa para o próximo da fila. */
  override async alarm() {
    await this.showBanner();
  }

  private async showBanner() {
    const { banner, wake } = this.people.advance();
    if (wake) await this.ctx.storage.setAlarm(wake);
    for (const [ws] of this.members()) send(ws, { t: "banner", banner });
  }

  override async fetch(request: Request) {
    const file = new URL(request.url).pathname.match(/\/(files|avatars)(?:\/([^/]+))?$/);
    if (file?.[1] === "avatars") return file[2] ? this.avatar(file[2]) : this.upload(request, true);
    if (file) return file[2] ? this.download(file[2]) : this.upload(request, false);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: ClientMessage;
    try {
      if (typeof raw !== "string" || raw.length > MAX_MESSAGE) throw 0;
      msg = JSON.parse(raw);
    } catch {
      return ws.close(CLOSE_BAD_REQUEST, "mensagem inválida");
    }
    if (msg.t === "hello") return this.join(ws, msg);
    if (msg.t !== "req" || !member(ws)) return ws.close(CLOSE_BAD_REQUEST, "mensagem inválida");
    try {
      const handler = this.handlers[msg.op] as ((ws: WebSocket, args: unknown) => Promise<unknown>) | undefined;
      if (!handler) throw new Error("Operação desconhecida");
      send(ws, { t: "res", n: msg.n, data: await handler(ws, msg.args ?? {}) });
    } catch (e) {
      console.error(msg.op, e);
      send(ws, { t: "err", n: msg.n, error: e instanceof Error ? e.message : "Erro inesperado" });
    }
  }

  override async webSocketClose(ws: WebSocket) {
    this.leave(ws);
  }

  override async webSocketError(ws: WebSocket) {
    this.leave(ws);
  }

  private async join(ws: WebSocket, msg: { nick: string; token: string }) {
    const nick = cleanNick(msg.nick);
    if (!nick || typeof msg.token !== "string" || msg.token.length < 16 || member(ws)) {
      return ws.close(CLOSE_BAD_REQUEST, "entrada inválida");
    }
    // O id público é o hash de um segredo do navegador: reconectar mantém a
    // identidade, e ninguém consegue assumir a de outra pessoa.
    const id = await hash(msg.token);
    const others = this.members().filter(([s]) => s !== ws);
    const previous = others.filter(([, m]) => m.id === id);
    if (others.length - previous.length >= Number(this.env.MAX_PEERS || 20)) {
      return ws.close(CLOSE_FULL, "sala cheia");
    }
    for (const [old] of previous) {
      old.serializeAttachment(null);
      old.close(CLOSE_REPLACED, "substituída");
    }
    ws.serializeAttachment({ id, nick, share: null, watches: {}, voice: null } satisfies Member);
    this.broadcast();
    const [iceServers, status] = await Promise.all([this.sfu.iceServers(), usage(this.env).status()]);
    send(ws, { t: "welcome", id, iceServers, usage: status, voiceIdleMinutes: Number(this.env.VOICE_IDLE_MINUTES) || 30 });
    send(ws, { t: "chat", replace: true, ...this.chat.recent() });
    send(ws, { t: "tags", ...this.people.tags() });
    send(ws, { t: "banner", banner: this.people.advance().banner });
  }

  /** Arquivo para o chat. Só quem está na sala envia: o token é o mesmo do WebSocket. */
  private async upload(request: Request, avatar: boolean) {
    const token = request.headers.get("X-Token") ?? "";
    const type = request.headers.get("Content-Type") ?? "";
    const author = token.length >= 16 ? await hash(token) : "";
    if (!author || !this.members().some(([, m]) => m.id === author)) return fail(403, "Entre na sala para enviar arquivos.");
    if (avatar) {
      if (Number(request.headers.get("Content-Length") ?? 0) > AVATAR_MAX) return fail(413, "A foto passa de 256 KB.");
      try {
        return Response.json({ id: await this.people.storeAvatar(type, await request.arrayBuffer()) });
      } catch (e) {
        return fail(400, e instanceof Error ? e.message : "Foto inválida");
      }
    }
    if (!isFileType(type)) return fail(415, "Esse tipo de arquivo não é aceito.");
    if (Number(request.headers.get("Content-Length") ?? 0) > FILE_MAX) return fail(413, "O arquivo passa de 10 MB.");
    const data = await request.arrayBuffer();
    if (data.byteLength > FILE_MAX) return fail(413, "O arquivo passa de 10 MB.");
    try {
      return Response.json({ id: this.chat.store(type, data, author) });
    } catch (e) {
      return fail(400, e instanceof Error ? e.message : "Arquivo inválido");
    }
  }

  private avatar(id: string) {
    const file = AVATAR_ID.test(id) ? this.people.avatar(id) : null;
    return file ? serve(file.type, file.data) : fail(404, "Foto não encontrada.");
  }

  private download(id: string) {
    const file = FILE_ID.test(id) ? this.chat.file(id) : null;
    return file ? serve(file.type, file.body) : fail(404, "Arquivo apagado.");
  }

  private leave(ws: WebSocket) {
    if (!member(ws)) return;
    ws.serializeAttachment(null);
    this.broadcast();
  }

  private handlers: { [K in Op]: (ws: WebSocket, args: Requests[K]["in"]) => Promise<Requests[K]["out"]> } = {
    publish: async (ws, { sdp, video, audio, light }) => {
      if (!str(sdp) || !str(video) || (audio !== null && !str(audio))) throw new Error("Pedido inválido");
      await this.withinLimit();
      const tracks = [{ mid: video, trackName: "video" }];
      if (audio !== null) tracks.push({ mid: audio, trackName: "audio" });
      const res = await this.sfu.publish(sdp, tracks);
      update(ws, (m) => {
        m.share = {
          id: crypto.randomUUID().slice(0, 8),
          session: res.session, audio: audio !== null, light: !!light, live: false,
        };
      });
      return { sdp: res.sdp };
    },

    live: async (ws) => {
      update(ws, (m) => {
        if (!m.share) throw new Error("Nenhuma transmissão ativa");
        m.share.live = true;
      });
      this.broadcast();
      return {};
    },

    unpublish: async (ws) => {
      update(ws, (m) => { m.share = null; });
      this.broadcast();
      return {};
    },

    watch: async (ws, { peer, layer }) => {
      if (!isLayer(layer)) throw new Error("Pedido inválido");
      const share = this.liveShare(peer);
      const known = member(ws)!.watches;
      if (!(peer in known) && Object.keys(known).length >= MAX_WATCHES) {
        throw new Error("Limite de telas abertas atingido");
      }
      await this.withinLimit();
      const names = share.audio ? ["video", "audio"] : ["video"];
      const { sdp, session, mid } = await this.sfu.pull(share.session, names, share.light ? layer : null);
      update(ws, (m) => { m.watches[peer] = { session, mid, share: share.id, layer }; });
      this.broadcast();
      return { sdp };
    },

    answer: async (ws, { peer, sdp }) => {
      const watch = member(ws)?.watches[peer];
      if (!watch || !str(sdp)) throw new Error("Pedido inválido");
      await this.sfu.answer(watch.session, sdp);
      return {};
    },

    layer: async (ws, { peer, layer }) => {
      const watch = member(ws)?.watches[peer];
      if (!watch || !isLayer(layer)) throw new Error("Pedido inválido");
      await this.sfu.setLayer(watch.session, watch.mid, layer);
      update(ws, (m) => { const w = m.watches[peer]; if (w) w.layer = layer; });
      this.broadcast();
      return {};
    },

    unwatch: async (ws, { peer }) => {
      update(ws, (m) => { delete m.watches[peer]; });
      this.broadcast();
      return {};
    },

    voiceJoin: async (ws, { channel, sdp, mid }) => {
      if (!isVoiceChannel(channel) || !str(sdp) || !str(mid)) throw new Error("Pedido inválido");
      await this.withinLimit();
      const res = await this.sfu.publish(sdp, [{ mid, trackName: "voice" }]);
      update(ws, (m) => {
        m.voice = { id: crypto.randomUUID().slice(0, 8), channel, session: res.session, muted: false, deaf: false, live: false };
      });
      return { sdp: res.sdp };
    },

    voiceLive: async (ws) => {
      update(ws, (m) => {
        if (!m.voice) throw new Error("Você não está num canal de voz");
        m.voice.live = true;
      });
      this.broadcast();
      return {};
    },

    voiceState: async (ws, { muted, deaf }) => {
      update(ws, (m) => {
        if (!m.voice) throw new Error("Você não está num canal de voz");
        m.voice.muted = muted === true;
        m.voice.deaf = deaf === true;
      });
      this.broadcast();
      return {};
    },

    voiceLeave: async (ws) => {
      update(ws, (m) => { m.voice = null; });
      this.broadcast();
      return {};
    },

    listen: async (ws, { peer }) => {
      const mine = member(ws)?.voice;
      const theirs = this.members().find(([, m]) => m.id === peer)?.[1].voice;
      if (!mine?.live || !theirs?.live || theirs.channel !== mine.channel) {
        throw new Error("Essa pessoa não está no seu canal de voz");
      }
      await this.withinLimit();
      const { sdp, session } = await this.sfu.pull(theirs.session, ["voice"], null);
      return { sdp, session };
    },

    listenAnswer: async (_ws, { session, sdp }) => {
      if (typeof session !== "string" || !/^[\w-]{8,64}$/.test(session) || !str(sdp)) throw new Error("Pedido inválido");
      await this.sfu.answer(session, sdp);
      return {};
    },

    say: async (ws, { channel, text, file, w, h, name }) => {
      const me = member(ws)!;
      if (!isChatChannel(channel) || typeof text !== "string" || (file !== null && (typeof file !== "string" || !FILE_ID.test(file)))) {
        throw new Error("Pedido inválido");
      }
      const size = (v: unknown) => (Number.isInteger(v) && (v as number) > 0 && (v as number) < 100_000 ? (v as number) : 0);
      const fileName = typeof name === "string" ? [...name.replace(/\p{C}/gu, "")].slice(0, 120).join("") : "";
      const message = this.chat.add(channel, me.id, me.nick, me.avatar ?? null, text, file ? { id: file, w: size(w), h: size(h), name: fileName } : null);
      for (const [other] of this.members()) send(other, { t: "chat", messages: [message] });
      return {};
    },

    unsay: async (ws, { id }) => {
      if (!Number.isInteger(id) || !this.chat.remove(id, member(ws)!.id)) throw new Error("Não foi possível apagar a mensagem");
      for (const [other] of this.members()) send(other, { t: "unchat", id });
      return {};
    },

    react: async (ws, { id, emoji }) => {
      if (!Number.isInteger(id) || !isEmoji(emoji)) throw new Error("Pedido inválido");
      const reactions = this.chat.react(id, emoji, member(ws)!.nick);
      if (!reactions) throw new Error("Essa mensagem foi apagada");
      for (const [other] of this.members()) send(other, { t: "react", id, reactions });
      return {};
    },

    profile: async (ws, { avatar }) => {
      if (avatar !== null && (typeof avatar !== "string" || !AVATAR_ID.test(avatar) || !this.people.hasAvatar(avatar))) {
        throw new Error("Foto não encontrada. Envie de novo.");
      }
      update(ws, (m) => { m.avatar = avatar; });
      this.broadcast();
      return {};
    },

    tagCreate: async (_ws, { name, color }) => {
      const id = this.people.createTag(name, color);
      this.broadcastTags();
      return { id };
    },

    tagDelete: async (_ws, { id }) => {
      if (!Number.isInteger(id)) throw new Error("Pedido inválido");
      this.people.deleteTag(id);
      this.broadcastTags();
      return {};
    },

    tagSet: async (_ws, { nick, tag, on }) => {
      const clean = cleanNick(nick);
      if (!clean || !Number.isInteger(tag)) throw new Error("Pedido inválido");
      this.people.setTag(clean, tag, on === true);
      this.broadcastTags();
      return {};
    },

    bannerPost: async (ws, { text }) => {
      const me = member(ws)!;
      const next = this.people.post(me.nick, me.avatar ?? null, text);
      await this.showBanner();
      return { next };
    },

    history: async (_ws, { channel, before }) => {
      if (!isChatChannel(channel) || !Number.isInteger(before)) throw new Error("Pedido inválido");
      return this.chat.page(channel, before);
    },

    usage: async (_ws, { bytes }) => {
      if (typeof bytes !== "number" || !(bytes >= 0)) throw new Error("Pedido inválido");
      return bytes > 0 ? usage(this.env).add(bytes) : usage(this.env).status();
    },
  };

  /** Passou do teto do mês: ninguém começa a transmitir ou assistir até o ciclo virar. */
  private async withinLimit() {
    const { used, limit, resets } = await usage(this.env).status();
    if (used < limit) return;
    const [, month, day] = resets.split("-");
    throw new Error(`O limite de tráfego do mês acabou. Volta a funcionar em ${day}/${month}.`);
  }

  private liveShare(peer: string) {
    const share = this.members().find(([, m]) => m.id === peer)?.[1].share;
    if (!share?.live) throw new Error("Essa tela não está mais sendo compartilhada");
    return share;
  }

  private members() {
    return this.ctx.getWebSockets().flatMap((ws): [WebSocket, Member][] => {
      const m = member(ws);
      return m ? [[ws, m]] : [];
    });
  }

  private broadcastTags() {
    const tags = this.people.tags();
    for (const [ws] of this.members()) send(ws, { t: "tags", ...tags });
  }

  private broadcast() {
    const all = this.members();
    const live = new Map(all.flatMap(([, m]) => (m.share?.live ? [[m.id, m.share.id] as const] : [])));
    const peers = all.map(([, { id, nick, avatar, share, watches, voice }]): Peer => ({
      id,
      nick,
      avatar: avatar ?? null,
      share: share?.live ? { id: share.id, audio: share.audio, light: share.light } : null,
      voice: voice?.live ? { id: voice.id, channel: voice.channel, muted: voice.muted, deaf: voice.deaf } : null,
      watching: Object.fromEntries(
        Object.entries(watches).filter(([p, w]) => live.get(p) === w.share).map(([p, w]) => [p, w.layer]),
      ),
    }));
    for (const [ws] of all) send(ws, { t: "state", peers });
  }
}

/** Arquivo enviado por alguém: nunca roda como página, e o id nunca muda de conteúdo. */
function serve(type: string, body: BodyInit) {
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
    },
  });
}

const fail = (status: number, error: string) => Response.json({ error }, { status });

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

const member = (ws: WebSocket) => ws.deserializeAttachment() as Member | null;

/** Relê o anexo na hora de gravar: outra mensagem pode ter mudado o estado durante um await. */
function update(ws: WebSocket, change: (m: Member) => void) {
  const m = member(ws);
  if (!m) throw new Error("Você saiu da sala");
  change(m);
  ws.serializeAttachment(m);
}

function send(ws: WebSocket, msg: ServerMessage) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // O socket já fechou; webSocketClose cuida do resto.
  }
}

async function hash(token: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));
  return [...bytes.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
