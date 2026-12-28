import { HeadphoneOffIcon, HeadphonesIcon, MicIcon, MicOffIcon, PhoneOffIcon, Volume2Icon } from "lucide-react";
import { useEffect, useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { VOICE_CHANNELS, type Peer, type VoiceChannel } from "../../shared/protocol";
import { avatar } from "../bitmap";
import type { RoomClient } from "../room";
import { storedVoiceVolume } from "../voice";

/** Canais de voz da sala, no estilo do Discord: clique no canal para entrar. */
export function VoicePanel({ room }: { room: RoomClient }) {
  const voice = room.voice;
  const me = room.me.value;
  const peers = room.peers.value;
  const mine = voice.channel.value;
  const status = voice.status.value;
  const speaking = voice.speaking.value;
  const open = room.status.value === "open";

  return (
    <aside class="flex min-h-0 flex-col border-b bg-card md:border-r md:border-b-0" aria-label="Canais de voz">
      <h2 class="px-3 pt-3 pb-1 text-sm font-medium text-muted-foreground">Canais de voz</h2>
      <ul class="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {VOICE_CHANNELS.map((channel) => (
          <Channel key={channel} channel={channel} here={mine === channel} disabled={!open}
            members={peers.filter((p) => p.voice?.channel === channel)}
            me={me} speaking={speaking} room={room} />
        ))}
      </ul>

      {voice.idleWarning.value && (
        <div role="alert" class="mx-2 mb-2 grid gap-2 rounded-md border border-destructive/60 p-2 text-sm">
          Você vai sair do canal em breve por estar sem falar.
          <Button size="sm" variant="secondary" onClick={() => voice.stillHere()}>Continuar no canal</Button>
        </div>
      )}

      {mine && (
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 border-t p-2 md:grid">
          <p class="min-w-0 flex-1 truncate px-1 text-sm" aria-live="polite">
            {status === "on" ? <>Conectado em <b>{mine}</b></> : `Conectando em ${mine}…`}
          </p>
          <div class="flex gap-1 md:w-full">
            <Toggle on={voice.muted.value} label={voice.muted.value ? "Ligar microfone" : "Desligar microfone"}
              onClick={() => voice.setMuted(!voice.muted.value)}>
              {voice.muted.value ? <MicOffIcon /> : <MicIcon />}
            </Toggle>
            <Toggle on={voice.deaf.value} label={voice.deaf.value ? "Voltar a ouvir" : "Parar de ouvir"}
              onClick={() => voice.setDeaf(!voice.deaf.value)}>
              {voice.deaf.value ? <HeadphoneOffIcon /> : <HeadphonesIcon />}
            </Toggle>
            <Button variant="ghost" size="icon" aria-label="Sair do canal de voz" title="Sair do canal de voz"
              className="text-destructive hover:text-destructive md:ml-auto" onClick={() => voice.leave()}>
              <PhoneOffIcon />
            </Button>
          </div>
          <div class="w-full max-md:hidden"><MicPicker room={room} /></div>
        </div>
      )}
    </aside>
  );
}

function Channel({ channel, here, disabled, members, me, speaking, room }: {
  channel: VoiceChannel; here: boolean; disabled: boolean; members: Peer[]; me: string;
  speaking: ReadonlySet<string>; room: RoomClient;
}) {
  return (
    <li class="grid">
      <button type="button" disabled={disabled} aria-current={here ? "true" : undefined}
        onClick={() => void room.voice.join(channel)}
        class="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50 aria-[current]:bg-accent aria-[current]:font-medium">
        <Volume2Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {channel}
        {members.length > 0 && <span class="ml-auto text-xs text-muted-foreground tabular-nums">{members.length}</span>}
      </button>
      {members.length > 0 && (
        <ul class="grid gap-0.5 pb-1 pl-6" aria-label={`Em ${channel}`}>
          {members.map((p) => <Member key={p.id} peer={p} self={p.id === me} talking={speaking.has(p.id)} room={room} />)}
        </ul>
      )}
    </li>
  );
}

function Member({ peer, self, talking, room }: { peer: Peer; self: boolean; talking: boolean; room: RoomClient }) {
  const [adjusting, setAdjusting] = useState(false);
  const [volume, setVolume] = useState(() => storedVoiceVolume(peer.nick));
  const canAdjust = !self && room.voice.channel.value === peer.voice?.channel;
  return (
    <li class="grid">
      <button type="button" disabled={!canAdjust} aria-expanded={canAdjust ? adjusting : undefined}
        title={canAdjust ? `Volume de ${peer.nick}` : undefined}
        onClick={() => setAdjusting(!adjusting)}
        class="flex items-center gap-2 rounded-md px-2 py-1 text-left text-sm enabled:hover:bg-accent disabled:cursor-default">
        <img src={avatar(peer.nick)} alt=""
          class={`pixelated size-6 shrink-0 rounded-sm transition-shadow ${talking ? "ring-2 ring-primary ring-offset-2 ring-offset-card" : ""}`} />
        <span class={`truncate ${talking ? "text-foreground" : "text-muted-foreground"}`}>
          {peer.nick}{self && " (você)"}
        </span>
        {talking && <span class="sr-only">, falando</span>}
        <span class="ml-auto flex gap-1 text-muted-foreground [&>svg]:size-3.5">
          {peer.voice?.muted && <MicOffIcon aria-label="microfone desligado" />}
          {peer.voice?.deaf && <HeadphoneOffIcon aria-label="sem ouvir" />}
        </span>
      </button>
      {adjusting && canAdjust && (
        <input type="range" min={0} max={1} step={0.05} value={volume}
          aria-label={`Volume da voz de ${peer.nick}`} aria-valuetext={`${Math.round(volume * 100)}%`}
          onInput={(e) => {
            const v = Number(e.currentTarget.value);
            setVolume(v);
            room.voice.setVolume(peer.id, peer.nick, v);
          }}
          class="mx-2 mb-1 h-1.5 cursor-pointer accent-primary" />
      )}
    </li>
  );
}

function Toggle({ on, label, onClick, children }: {
  on: boolean; label: string; onClick(): void; children: preact.ComponentChildren;
}) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} aria-pressed={on} onClick={onClick}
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
    <NativeSelect aria-label="Microfone" value={current} size="sm" className="w-full"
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
