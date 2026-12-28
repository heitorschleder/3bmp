import { CheckIcon, ImageUpIcon, KeyboardIcon, PlusIcon, Trash2Icon, Volume1Icon, Volume2Icon, VolumeXIcon, XIcon } from "lucide-react";
import { useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TAG_NAME_MAX, nickKey, type Peer, type Tag } from "../../shared/protocol";
import { avatar as pixelAvatar } from "../bitmap";
import { hotkeyFrom, hotkeyLabel, muteHotkey, setMuteHotkey, setSounds, sounds } from "../people";
import type { RoomClient } from "../room";
import { MAX_VOICE_VOLUME, storedVoiceVolume } from "../voice";

/** Foto de perfil, ou o desenho gerado do nickname para quem não escolheu uma. */
export function Avatar({ room, nick, avatar, className = "" }: {
  room: RoomClient; nick: string; avatar: string | null; className?: string;
}) {
  const [broken, setBroken] = useState(false);
  if (avatar && !broken) {
    return <img src={room.avatarUrl(avatar)} alt="" class={`shrink-0 rounded-sm object-cover ${className}`} onError={() => setBroken(true)} />;
  }
  return <img src={pixelAvatar(nick)} alt="" class={`pixelated shrink-0 rounded-sm ${className}`} />;
}

export function TagChip({ tag, onRemove }: { tag: Tag; onRemove?(): void }) {
  return (
    <span class="inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-1.5 pl-2 text-xs"
      style={{ borderColor: `${tag.color}aa`, backgroundColor: `${tag.color}22` }}>
      <span aria-hidden class="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />
      <span class="truncate">{tag.name}</span>
      {onRemove && (
        <button type="button" aria-label={`Tirar a tag ${tag.name}`} title="Tirar a tag" onClick={onRemove}
          class="grid size-4 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground">
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}

export const tagsOf = (room: RoomClient, nick: string) => {
  const { tags, assigned } = room.tags.value;
  return (assigned[nickKey(nick)] ?? []).flatMap((id) => tags.filter((t) => t.id === id));
};

/** Bolinhas com as cores das tags, ao lado do nome nas listas. */
export function TagDots({ room, nick }: { room: RoomClient; nick: string }) {
  const tags = tagsOf(room, nick).slice(0, 3);
  if (!tags.length) return null;
  return (
    <span class="flex shrink-0 gap-0.5" title={tags.map((t) => t.name).join(", ")}>
      {tags.map((t) => <span key={t.id} aria-hidden class="size-2 rounded-full" style={{ backgroundColor: t.color }} />)}
      <span class="sr-only">, {tags.map((t) => t.name).join(", ")}</span>
    </span>
  );
}

/**
 * Cartão de uma pessoa: foto, tags e, para quem está no meu canal de voz, o
 * volume dela. O meu cartão troca a foto.
 */
export function UserCard({ room, peer, children, side = "right" }: {
  room: RoomClient; peer: Peer; children: preact.ComponentChildren; side?: "right" | "top";
}) {
  const self = peer.id === room.me.value;
  const canAdjust = !self && !!peer.voice && room.voice.channel.value === peer.voice.channel;
  return (
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side={side} align="start" className="grid w-72 gap-4 p-3" aria-label={`Cartão de ${peer.nick}`}>
        <div class="flex items-center gap-3">
          <Avatar room={room} nick={peer.nick} avatar={peer.avatar} className="size-14" />
          <div class="min-w-0">
            <p class="truncate font-medium">{peer.nick}{self && <span class="font-normal text-muted-foreground"> (você)</span>}</p>
            <p class="text-xs text-muted-foreground">
              {peer.voice ? `No canal ${peer.voice.channel}` : peer.share ? "Compartilhando a tela" : "Na sala"}
            </p>
          </div>
        </div>
        {self && <PhotoPicker room={room} />}
        <Tags room={room} nick={peer.nick} />
        {canAdjust && <VoiceVolume room={room} peer={peer} />}
      </PopoverContent>
    </Popover>
  );
}

function PhotoPicker({ room }: { room: RoomClient }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const change = async (file: File | null) => {
    setBusy(true);
    try {
      await room.setAvatar(file);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível trocar a foto");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="flex gap-2">
      <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" class="hidden" tabIndex={-1}
        aria-label="Arquivo da foto de perfil"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file) void change(file);
        }} />
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
        <ImageUpIcon />{room.myAvatar.value ? "Trocar foto" : "Escolher foto"}
      </Button>
      {room.myAvatar.value && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(null)}>Remover foto</Button>
      )}
    </div>
  );
}

const PALETTE = ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#0090ff", "#8e4ec6", "#d6409f", "#a39e95"];

function Tags({ room, nick }: { room: RoomClient; nick: string }) {
  const [picking, setPicking] = useState(false);
  const mine = tagsOf(room, nick);
  const set = (tag: number, on: boolean) =>
    room.request("tagSet", { nick, tag, on }).catch((e: Error) => toast.error(e.message));
  return (
    <section class="grid gap-2" aria-label="Tags">
      <div class="flex flex-wrap items-center gap-1.5">
        {mine.map((t) => <TagChip key={t.id} tag={t} onRemove={() => void set(t.id, false)} />)}
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <PlusIcon />Tag
        </Button>
      </div>
      {picking && <TagPicker room={room} has={new Set(mine.map((t) => t.id))} onToggle={(id, on) => void set(id, on)} />}
    </section>
  );
}

/** Lista das tags da sala para pôr ou tirar, e o formulário de tag nova. */
function TagPicker({ room, has, onToggle }: { room: RoomClient; has: ReadonlySet<number>; onToggle(id: number, on: boolean): void }) {
  const tags = room.tags.value.tags;
  const [name, setName] = useState("");
  const [color, setColor] = useState(PALETTE[5]!);
  const create = async (e: Event) => {
    e.preventDefault();
    try {
      const { id } = await room.request("tagCreate", { name, color });
      setName("");
      onToggle(id, true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível criar a tag");
    }
  };
  const remove = async (t: Tag) => {
    if (!confirm(`Apagar a tag "${t.name}" de todo mundo?`)) return;
    await room.request("tagDelete", { id: t.id }).catch((err: Error) => toast.error(err.message));
  };
  return (
    <div class="grid gap-2 rounded-md border p-2">
      {tags.length > 0 && (
        <ul class="grid max-h-40 gap-0.5 overflow-y-auto">
          {tags.map((t) => (
            <li key={t.id} class="group flex items-center gap-1">
              <button type="button" role="menuitemcheckbox" aria-checked={has.has(t.id)} onClick={() => onToggle(t.id, !has.has(t.id))}
                class="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1 text-left text-sm hover:bg-accent">
                <span class="grid size-4 shrink-0 place-items-center">{has.has(t.id) && <CheckIcon className="size-3.5" />}</span>
                <span aria-hidden class="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />
                <span class="truncate">{t.name}</span>
              </button>
              <button type="button" aria-label={`Apagar a tag ${t.name}`} title="Apagar a tag de todo mundo" onClick={() => void remove(t)}
                class="grid size-6 place-items-center rounded-sm text-muted-foreground opacity-0 group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
                <Trash2Icon className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form class="grid gap-2" onSubmit={create}>
        <Input value={name} maxLength={TAG_NAME_MAX} placeholder="Nome da tag nova" aria-label="Nome da tag nova" className="h-8"
          onInput={(e) => setName(e.currentTarget.value)} />
        <div class="flex flex-wrap items-center gap-1" role="radiogroup" aria-label="Cor da tag">
          {PALETTE.map((c) => (
            <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={`Cor ${c}`} onClick={() => setColor(c)}
              class="size-5 rounded-full ring-offset-2 ring-offset-popover aria-checked:ring-2 aria-checked:ring-foreground" style={{ backgroundColor: c }} />
          ))}
          <label class="relative size-5 cursor-pointer rounded-full border border-dashed border-muted-foreground"
            title="Outra cor" style={PALETTE.includes(color) ? {} : { backgroundColor: color, borderStyle: "solid" }}>
            <input type="color" value={color} aria-label="Outra cor" class="absolute inset-0 cursor-pointer opacity-0"
              onInput={(e) => setColor(e.currentTarget.value)} />
          </label>
        </div>
        <Button size="sm" type="submit" disabled={!name.trim()}>Criar e pôr a tag</Button>
      </form>
    </div>
  );
}

/** Volume da voz de alguém, só para mim: de 0 a 200%, com atalhos para mudo e 100%. */
function VoiceVolume({ room, peer }: { room: RoomClient; peer: Peer }) {
  const [volume, setVolume] = useState(() => storedVoiceVolume(peer.nick));
  const [before, setBefore] = useState(1);
  const apply = (v: number) => {
    setVolume(v);
    room.voice.setVolume(peer.id, peer.nick, v);
  };
  const percent = Math.round(volume * 100);
  const Icon = volume === 0 ? VolumeXIcon : volume < 0.5 ? Volume1Icon : Volume2Icon;
  return (
    <section class="grid gap-2" aria-label="Volume da voz">
      <div class="flex items-center justify-between text-sm">
        <span>Volume da voz</span>
        <output class="tabular-nums text-muted-foreground">{percent}%</output>
      </div>
      <div class="flex items-center gap-2">
        <Button size="icon" variant="ghost" className="size-8" aria-pressed={volume === 0}
          aria-label={volume === 0 ? `Voltar a ouvir ${peer.nick}` : `Silenciar ${peer.nick} só para mim`}
          title={volume === 0 ? "Voltar a ouvir" : "Silenciar só para mim"}
          onClick={() => {
            if (volume === 0) apply(before || 1);
            else {
              setBefore(volume);
              apply(0);
            }
          }}>
          <Icon />
        </Button>
        <input type="range" min={0} max={MAX_VOICE_VOLUME} step={0.05} value={volume}
          aria-label={`Volume da voz de ${peer.nick}`} aria-valuetext={`${percent}%`}
          onInput={(e) => apply(Number(e.currentTarget.value))}
          class="h-1.5 flex-1 cursor-pointer appearance-none rounded-full [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-primary"
          style={{ background: `linear-gradient(to right, var(--primary) ${(volume / MAX_VOICE_VOLUME) * 100}%, var(--input) 0)` }} />
      </div>
      <div class="flex justify-between text-xs text-muted-foreground">
        <span>0%</span>
        <button type="button" class="rounded-sm px-1 hover:text-foreground" onClick={() => apply(1)}>100%</button>
        <span>200%</span>
      </div>
    </section>
  );
}

/** Atalho para ligar e desligar o microfone e os sons de entrada e saída. */
export function VoiceSettings({ room }: { room: RoomClient }) {
  const [recording, setRecording] = useState(false);
  const key = muteHotkey.value;
  return (
    <Popover onOpenChange={(open) => !open && setRecording(false)}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" aria-label="Configurações de voz" title={key ? `Configurações de voz (atalho: ${hotkeyLabel(key)})` : "Configurações de voz"}>
          <KeyboardIcon />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="grid gap-4 p-3">
        <section class="grid gap-2">
          <h3 class="text-sm font-medium">Atalho para ligar e desligar o microfone</h3>
          {recording ? (
            <button type="button" ref={(el) => el?.focus()}
              class="h-9 rounded-md border border-primary bg-background text-sm text-muted-foreground"
              onKeyDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.key === "Escape") return setRecording(false);
                const next = hotkeyFrom(e);
                if (!next) return;
                setMuteHotkey(next);
                setRecording(false);
              }}
              onBlur={() => setRecording(false)}>
              Pressione a tecla ou combinação…
            </button>
          ) : (
            <div class="flex items-center gap-2">
              <kbd class="flex h-9 min-w-0 flex-1 items-center rounded-md border bg-background px-3 font-sans text-sm">
                {key ? hotkeyLabel(key) : <span class="text-muted-foreground">Nenhum</span>}
              </kbd>
              <Button size="sm" variant="secondary" onClick={() => setRecording(true)}>{key ? "Trocar" : "Definir"}</Button>
              {key && <Button size="sm" variant="ghost" onClick={() => setMuteHotkey(null)}>Remover</Button>}
            </div>
          )}
          <p class="text-xs text-muted-foreground">
            Funciona com a janela do 3BMP em foco. Com o jogo em primeiro plano, o navegador não recebe as teclas.
          </p>
        </section>
        <div class="flex items-start gap-2">
          <Checkbox id="noise" className="mt-0.5" checked={room.voice.noiseSuppression.value}
            onCheckedChange={(v) => void room.voice.setNoiseSuppression(v === true)} />
          <Label htmlFor="noise" className="grid gap-0.5 font-normal">
            Supressão de ruído
            <span class="text-xs text-muted-foreground">Tira teclado, ventilador e barulho de fundo da sua voz.</span>
          </Label>
        </div>
        <div class="flex items-center gap-2">
          <Checkbox id="sounds" checked={sounds.value} onCheckedChange={(v) => setSounds(v === true)} />
          <Label htmlFor="sounds" className="font-normal">Tocar sons quando alguém entra, sai ou manda um aviso</Label>
        </div>
      </PopoverContent>
    </Popover>
  );
}
