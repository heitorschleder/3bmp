import { GavelIcon, HashIcon, XIcon, HeadphoneOffIcon, HeadphonesIcon, MessageSquareIcon, MicIcon, MicOffIcon, MonitorIcon, PhoneOffIcon, SpadeIcon, Volume2Icon } from "lucide-react";
import { useEffect, useState } from "preact/hooks";
import { Avatar, TagDots, UserCard, VoiceSettings, targetOf } from "./People";
import { SearchButton } from "./Search";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { JAIL, TEXT_CHANNEL, VOICE_CHANNELS, dmOther, type ChatChannel, type Peer, type VoiceChannel } from "../../shared/protocol";
import { POWERS, may, roleColor } from "../../shared/powers";
import { signal } from "@preact/signals";
import { toast } from "sonner";
import type { RoomClient } from "../room";
import { openCasino } from "../casino/open";

/** Canais da sala, no estilo do Discord: o de texto abre o chat, e um de voz entra nele. */
export function VoicePanel({ room }: { room: RoomClient }) {
  const voice = room.voice;
  const me = room.me.value;
  const peers = room.peers.value;
  const mine = voice.channel.value;
  const status = voice.status.value;
  const speaking = voice.speaking.value;
  const open = room.status.value === "open";

  return (
    <aside class="flex min-h-0 min-w-0 flex-col border-b bg-card md:border-r md:border-b-0" aria-label="Canais">
      <div class="min-h-0 flex-1 overflow-y-auto">
      <SearchButton room={room} />
      <h2 class="px-3 pt-3 pb-1 text-sm font-medium text-muted-foreground">Canais de texto</h2>
      <ul class="px-2 pb-1">
        <li class="grid">
          <button type="button" aria-current={room.chat.open.value === TEXT_CHANNEL ? "true" : undefined}
            onClick={() => room.chat.show(room.chat.open.value === TEXT_CHANNEL ? null : TEXT_CHANNEL)}
            class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent aria-[current]:bg-accent aria-[current]:font-medium">
            <HashIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            {TEXT_CHANNEL}
            <Unread count={room.chat.unread.value[TEXT_CHANNEL]} />
          </button>
        </li>
      </ul>
      <DirectMessages room={room} />
      <h2 class="px-3 pt-2 pb-1 text-sm font-medium text-muted-foreground">Canais de voz</h2>
      <ul class="px-2 pb-2">
        {VOICE_CHANNELS.map((channel) => (
          <Channel key={channel} channel={channel} here={mine === channel} disabled={!open}
            members={peers.filter((p) => p.voice?.channel === channel)}
            me={me} speaking={speaking} room={room} />
        ))}
        <Jail room={room} />
        <Casino room={room} />
      </ul>
      </div>

      {voice.idleWarning.value && (
        <div role="alert" class="mx-2 mb-2 grid gap-2 rounded-md border border-destructive/60 p-2 text-sm">
          Você vai sair do canal em breve por estar sem falar.
          <Button size="sm" variant="secondary" onClick={() => voice.stillHere()}>Continuar no canal</Button>
        </div>
      )}

      {mine && (
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 border-t p-2 md:grid md:grid-cols-[minmax(0,1fr)]">
          <p class="min-w-0 flex-1 truncate px-1 text-sm" aria-live="polite">
            {status === "on" ? <>Conectado em <b>{mine}</b></> : `Conectando em ${mine}…`}
          </p>
          <div class="flex gap-1 md:w-full">
            <Toggle on={voice.muted.value} disabled={room.account.value.silenced}
              label={room.account.value.silenced ? "Microfone silenciado pela moderação" : voice.muted.value ? "Ligar microfone" : "Desligar microfone"}
              onClick={() => room.toggleMute()}>
              {voice.muted.value ? <MicOffIcon /> : <MicIcon />}
            </Toggle>
            <Toggle on={voice.deaf.value} label={voice.deaf.value ? "Voltar a ouvir" : "Parar de ouvir"}
              onClick={() => voice.setDeaf(!voice.deaf.value)}>
              {voice.deaf.value ? <HeadphoneOffIcon /> : <HeadphonesIcon />}
            </Toggle>
            <VoiceSettings room={room} />
            <Button variant="ghost" size="icon" aria-label="Sair do canal de voz" title="Sair do canal de voz"
              className="text-destructive hover:text-destructive md:ml-auto" onClick={() => voice.leave()}>
              <PhoneOffIcon />
            </Button>
          </div>
          <div class="w-full min-w-0 max-md:hidden"><MicPicker room={room} /></div>
        </div>
      )}
    </aside>
  );
}

/** Quem está sendo arrastado para outro canal agora (só quem tem o poder Mover pessoas arrasta). */
const dragging = signal<Peer | null>(null);

/** Posso arrastar essa pessoa? Precisa do poder Mover pessoas, e ninguém sem Admin move um Admin. */
const canDrag = (room: RoomClient, peer: Peer) =>
  peer.id !== room.me.value && (!!peer.voice || jailed(room, peer.id)) && may(room.actor.value, POWERS.MOVE, targetOf(room, peer.id));

const jailed = (room: RoomClient, account: string) => !!room.accountOf(account)?.jailed;

function setJail(room: RoomClient, peer: Peer, on: boolean, channel?: VoiceChannel) {
  room.request("jail", { account: peer.id, on, ...(channel ? { channel } : {}) }).then(
    () => toast.success(on ? `${peer.nick} foi para a prisão` : channel ? `${peer.nick} saiu da prisão e foi para ${channel}` : `${peer.nick} saiu da prisão`),
    (e) => toast.error(e instanceof Error ? e.message : "Não deu certo"),
  );
}

function moveTo(room: RoomClient, peer: Peer, channel: VoiceChannel) {
  // Arrastar alguém da prisão para um canal solta a pessoa e a põe nesse canal.
  if (jailed(room, peer.id)) return setJail(room, peer, false, channel);
  room.request("move", { account: peer.id, channel }).then(
    () => toast.success(`${peer.nick} foi para ${channel}`),
    (e) => toast.error(e instanceof Error ? e.message : "Não deu para mover"),
  );
}

/** A entrada do Cassino: abre a mesa no centro e conta quem está sentado. */
function Casino({ room }: { room: RoomClient }) {
  const seated = room.casino.value?.seats.filter(Boolean).length ?? 0;
  return (
    <li class="grid" aria-label="Cassino">
      <button type="button" onClick={openCasino}
        class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">
        <SpadeIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        Cassino
        {seated > 0 && <span class="ml-auto text-xs text-muted-foreground tabular-nums">{seated}</span>}
      </button>
    </li>
  );
}

function Channel({ channel, here, disabled, members, me, speaking, room }: {
  channel: VoiceChannel; here: boolean; disabled: boolean; members: Peer[]; me: string;
  speaking: ReadonlySet<string>; room: RoomClient;
}) {
  const [over, setOver] = useState(false);
  const moving = dragging.value;
  const accepts = !!moving && (moving.voice?.channel !== channel || jailed(room, moving.id));
  return (
    <li class={`grid rounded-md transition-colors ${over && accepts ? "bg-primary/15 outline-2 outline-primary" : accepts ? "outline-1 outline-dashed outline-primary/50" : ""}`}
      onDragOver={(e) => {
        if (!accepts) return;
        e.preventDefault();
        e.dataTransfer!.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const peer = dragging.value;
        dragging.value = null;
        if (peer && accepts) moveTo(room, peer, channel);
      }}>
      <div class="flex items-center gap-0.5">
        <button type="button" disabled={disabled} aria-current={here ? "true" : undefined}
          onClick={() => void room.voice.join(channel)}
          class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50 aria-[current]:bg-accent aria-[current]:font-medium">
          <Volume2Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {channel}
          {members.length > 0 && <span class="ml-auto text-xs text-muted-foreground tabular-nums">{members.length}</span>}
        </button>
        <ChatButton room={room} channel={channel} />
      </div>
      {members.length > 0 && (
        <ul class="grid gap-0.5 pb-1 pl-6" aria-label={`Em ${channel}`}>
          {members.map((p) => <Member key={p.id} peer={p} self={p.id === me} talking={speaking.has(p.id)} room={room} />)}
        </ul>
      )}
    </li>
  );
}

/**
 * A prisão: sem canal de voz e sem começar a compartilhar a tela (quem já compartilhava continua).
 * Ninguém entra por conta própria; quem tem o poder Mover pessoas arrasta alguém para cá, ou usa o cartão.
 * Depois de JAIL_MIN_MS, o preso sai sozinho entrando num canal de voz.
 */
function Jail({ room }: { room: RoomClient }) {
  const [over, setOver] = useState(false);
  const moving = dragging.value;
  const accepts = !!moving && !jailed(room, moving.id);
  const peers = room.peers.value;
  const prisoners = room.accounts.value.filter((a) => a.jailed);
  return (
    <li class={`mt-1 grid rounded-md transition-colors ${over && accepts ? "bg-destructive/15 outline-2 outline-destructive" : accepts ? "outline-1 outline-dashed outline-destructive/50" : ""}`}
      aria-label={JAIL}
      onDragOver={(e) => {
        if (!accepts) return;
        e.preventDefault();
        e.dataTransfer!.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const peer = dragging.value;
        dragging.value = null;
        if (peer && accepts) setJail(room, peer, true);
      }}>
      <div class="flex items-center gap-2 px-2 py-1.5 text-sm text-muted-foreground" title="Sem canal de voz e sem compartilhar a tela">
        <GavelIcon className="size-4 shrink-0" aria-hidden />
        {JAIL}
        {prisoners.length > 0 && <span class="ml-auto text-xs tabular-nums">{prisoners.length}</span>}
      </div>
      {prisoners.length > 0 && (
        <ul class="grid gap-0.5 pb-1 pl-6" aria-label={`Na ${JAIL}`}>
          {prisoners.map((a) => {
            const peer = peers.find((p) => p.id === a.id);
            return peer
              ? <Member key={a.id} peer={peer} self={a.id === room.me.value} talking={false} room={room} />
              : (
                <li key={a.id} class="flex items-center gap-2 px-2 py-1 text-sm text-muted-foreground opacity-50">
                  <UserCard room={room} account={a.id}>
                    <button type="button" class="flex min-w-0 flex-1 items-center gap-2 text-left" title={`Perfil de ${a.nick}`}>
                      <Avatar room={room} nick={a.nick} avatar={a.avatar} className="size-6 grayscale" />
                      <span class="truncate">{a.nick}</span>
                      <span class="sr-only">, fora da sala</span>
                    </button>
                  </UserCard>
                </li>
              );
          })}
        </ul>
      )}
      {room.account.value.jailed && <JailTimer until={room.account.value.jailedUntil} />}
    </li>
  );
}

/** Para quem está preso: quanto falta para poder sair, e depois como sair. */
function JailTimer({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  const left = Math.ceil((until - now) / 1000);
  useEffect(() => {
    if (left <= 0) return;
    // Acorda logo depois de virar o segundo.
    const t = setTimeout(() => setNow(Date.now()), ((until - Date.now()) % 1000 || 1000) + 20);
    return () => clearTimeout(t);
  }, [now, until]);
  return (
    <p role="status" class="px-2 pb-1.5 pl-8 text-xs text-muted-foreground">
      {left > 0 ? `Você pode sair sozinho em ${left} s.` : "Você já pode sair: entre num canal de voz."}
    </p>
  );
}

/** Conversas privadas, a mais recente primeiro. Começa uma pelo cartão da pessoa (Mandar mensagem). */
function DirectMessages({ room }: { room: RoomClient }) {
  const dms = room.chat.dms.value;
  if (!dms.length) return null;
  const me = room.me.value;
  const online = new Set(room.peers.value.map((p) => p.id));
  return (
    <>
      <h2 class="px-3 pt-2 pb-1 text-sm font-medium text-muted-foreground">Mensagens privadas</h2>
      <ul class="px-2 pb-1" aria-label="Mensagens privadas">
        {dms.map((c) => {
          const other = dmOther(c, me);
          const account = room.accountOf(other);
          const nick = account?.nick ?? "Conta removida";
          const open = room.chat.open.value === c;
          return (
            <li key={c} class="group/dm relative grid">
              <button type="button" aria-current={open ? "true" : undefined} title={`Conversa com ${nick}`}
                onClick={() => room.chat.show(open ? null : c)}
                class="flex items-center gap-2 rounded-md py-1 pr-8 pl-2 text-left text-sm hover:bg-accent aria-[current]:bg-accent aria-[current]:font-medium">
                <span class="relative shrink-0">
                  <Avatar room={room} nick={nick} avatar={account?.avatar ?? null} className={`size-6 ${online.has(other) ? "" : "grayscale"}`} />
                  {online.has(other) && <span aria-hidden class="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-card" />}
                </span>
                <span class="truncate" style={nameStyle(room, other)}>{nick}</span>
                <Unread count={room.chat.unread.value[c]} />
              </button>
              <button type="button" aria-label={`Fechar a conversa com ${nick}`} title="Fechar a conversa (as mensagens ficam)"
                onClick={() => room.chat.close(c)}
                class="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded text-muted-foreground opacity-0 group-hover/dm:opacity-100 hover:bg-background hover:text-foreground focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** Abre o chat de um canal de voz, com o número de mensagens não lidas. */
function ChatButton({ room, channel }: { room: RoomClient; channel: ChatChannel }) {
  const open = room.chat.open.value === channel;
  const unread = room.chat.unread.value[channel] ?? 0;
  const label = `Chat de ${channel}${unread ? `, ${unread} ${unread === 1 ? "mensagem nova" : "mensagens novas"}` : ""}`;
  return (
    <button type="button" aria-label={label} title={`Chat de ${channel}`} aria-pressed={open}
      onClick={() => room.chat.show(open ? null : channel)}
      class="relative grid size-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground">
      <MessageSquareIcon className="size-4" aria-hidden />
      {unread > 0 && (
        <span aria-hidden class="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-destructive px-1 text-[0.625rem] leading-4 font-medium text-white tabular-nums">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </button>
  );
}

export function Unread({ count = 0 }: { count?: number }) {
  if (!count) return null;
  return (
    <span class="ml-auto min-w-5 rounded-full bg-destructive px-1.5 text-center text-xs leading-5 font-medium text-white tabular-nums">
      {count > 99 ? "99+" : count}<span class="sr-only"> {count === 1 ? "mensagem nova" : "mensagens novas"}</span>
    </span>
  );
}

/** O nome na lista ganha a cor do cargo mais alto da pessoa. */
export const nameStyle = (room: RoomClient, account: string) => {
  const color = roleColor(room.tags.value.tags, room.tags.value.assigned, account);
  return color ? { color } : undefined;
};

function Member({ peer, self, talking, room }: { peer: Peer; self: boolean; talking: boolean; room: RoomClient }) {
  const draggable = canDrag(room, peer);
  return (
    <li class={`flex items-center gap-0.5 ${draggable ? "cursor-grab active:cursor-grabbing" : ""} ${dragging.value?.id === peer.id ? "opacity-50" : ""}`}
      draggable={draggable}
      title={draggable ? (jailed(room, peer.id) ? `Arraste ${peer.nick} para um canal para soltar` : `Arraste ${peer.nick} para outro canal ou para a ${JAIL}`) : undefined}
      onDragStart={(e) => {
        if (!draggable) return;
        e.dataTransfer!.effectAllowed = "move";
        e.dataTransfer!.setData("text/plain", peer.nick);
        dragging.value = peer;
      }}
      onDragEnd={() => (dragging.value = null)}>
      <UserCard room={room} account={peer.id}>
        <button type="button" title={self ? "Seu perfil" : `Perfil e volume de ${peer.nick}`}
          class="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent">
          <Avatar room={room} nick={peer.nick} avatar={peer.avatar}
            className={`size-6 transition-shadow ${talking ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""}`} />
          <span class={`truncate ${talking ? "text-foreground" : "text-muted-foreground"}`} style={nameStyle(room, peer.id)}>
            {peer.nick}{self && " (você)"}
          </span>
          {talking && <span class="sr-only">, falando</span>}
          <TagDots room={room} account={peer.id} />
          <JailCount room={room} account={peer.id} />
          <span class="ml-auto flex gap-1 text-muted-foreground [&>svg]:size-3.5">
            {peer.silenced && <MicOffIcon aria-label="silenciado pela moderação" className="text-destructive" />}
            {peer.voice?.muted && !peer.silenced && <MicOffIcon aria-label="microfone desligado" />}
            {peer.voice?.deaf && <HeadphoneOffIcon aria-label="sem ouvir" />}
          </span>
        </button>
      </UserCard>
      {peer.share && <ScreenButton room={room} peer={peer} self={self} />}
    </li>
  );
}

/** Quantas vezes a pessoa foi para a prisão, ao lado do nome. */
export function JailCount({ room, account }: { room: RoomClient; account: string }) {
  const n = room.accountOf(account)?.jailCount ?? 0;
  if (!n) return null;
  const label = `Foi para a prisão ${n} ${n === 1 ? "vez" : "vezes"}`;
  return (
    <span title={label} class="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
      <GavelIcon className="size-3" aria-hidden />{n}<span class="sr-only"> {label}</span>
    </span>
  );
}

/** Ícone de tela de quem está transmitindo: clique para abrir (ou fechar) a tela da pessoa. */
export function ScreenButton({ room, peer, self }: { room: RoomClient; peer: Peer; self: boolean }) {
  const watching = room.watchers.value.has(peer.id);
  const label = self ? "Você está compartilhando a tela" : watching ? `Fechar a tela de ${peer.nick}` : `Assistir a tela de ${peer.nick}`;
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={self ? undefined : watching} disabled={self}
      onClick={() => (watching ? room.unwatch(peer.id) : room.watch(peer.id))}
      class="grid size-7 shrink-0 place-items-center rounded-md text-destructive enabled:hover:bg-accent aria-pressed:bg-destructive/20 disabled:cursor-default">
      <MonitorIcon className="size-4" aria-hidden />
    </button>
  );
}

function Toggle({ on, label, onClick, disabled, children }: {
  on: boolean; label: string; onClick(): void; disabled?: boolean; children: preact.ComponentChildren;
}) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} aria-pressed={on} onClick={onClick} disabled={disabled}
      className="aria-pressed:bg-destructive/20 aria-pressed:text-destructive">
      {children}
    </Button>
  );
}

/** Escolha do microfone; os nomes só aparecem depois que o navegador libera o microfone. */
function MicPicker({ room }: { room: RoomClient }) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [current, setCurrent] = useState(() => localStorage.getItem("micDevice") ?? "");
  const on = room.voice.status.value === "on";

  useEffect(() => {
    if (!on) return;
    const load = () => navigator.mediaDevices.enumerateDevices()
      .then((all) => setMics(all.filter((d) => d.kind === "audioinput" && d.label && d.deviceId !== "communications")))
      .catch(() => {});
    void load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () => navigator.mediaDevices.removeEventListener("devicechange", load);
  }, [on]);

  if (mics.length < 2) return null;
  return (
    <NativeSelect aria-label="Microfone" title="Microfone" value={current} size="sm" className="h-7 w-full truncate px-2 pr-7 text-xs data-[size=sm]:h-7"
      onChange={(e) => {
        const id = e.currentTarget.value;
        setCurrent(id);
        void room.voice.setMic(id);
      }}>
      {mics.map((d) => (
        <NativeSelectOption key={d.deviceId} value={d.deviceId === "default" ? "" : d.deviceId}>
          {d.deviceId === "default" ? `Padrão do sistema` : d.label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
