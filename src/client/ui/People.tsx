import {
  CheckIcon, GavelIcon, ImageUpIcon, LockOpenIcon, MessageCircleIcon, KeyRoundIcon, KeyboardIcon, MicIcon, MicOffIcon, PencilIcon, PlusIcon, ShieldIcon, Trash2Icon, UserXIcon,
  Volume1Icon, Volume2Icon, VolumeXIcon, XIcon,
} from "lucide-react";
import { useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  NICK_MAX, PASSWORD_MIN, TAG_NAME_MAX, VOICE_CHANNELS, dmChannel, type Account, type Peer, type Tag, type VoiceChannel,
} from "../../shared/protocol";
import { POWERS, POWER_LABELS, isAdminOf, may } from "../../shared/powers";
import { avatar as pixelAvatar } from "../bitmap";
import { DOWNLOAD_URL, desktop, globalHotkey, offerDownload } from "../desktop";
import { hotkeyFrom, hotkeyLabel, muteHotkey, setMuteHotkey, setSounds, sounds } from "../people";
import type { RoomClient } from "../room";
import { MAX_VOICE_VOLUME, NOISE_MODES, storedVoiceVolume, type NoiseMode } from "../voice";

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
      {tag.perms > 0
        ? <ShieldIcon aria-label="cargo" className="size-3 shrink-0" style={{ color: tag.color }} />
        : <span aria-hidden class="size-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} />}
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

export const tagsOf = (room: RoomClient, account: string) => {
  const { tags, assigned } = room.tags.value;
  return (assigned[account] ?? []).flatMap((id) => tags.filter((t) => t.id === id));
};

/** Bolinhas com as cores das tags, ao lado do nome nas listas. */
export function TagDots({ room, account }: { room: RoomClient; account: string }) {
  const tags = tagsOf(room, account).slice(0, 3);
  if (!tags.length) return null;
  return (
    <span class="flex shrink-0 gap-0.5" title={tags.map((t) => t.name).join(", ")}>
      {tags.map((t) => <span key={t.id} aria-hidden class="size-2 rounded-full" style={{ backgroundColor: t.color }} />)}
      <span class="sr-only">, {tags.map((t) => t.name).join(", ")}</span>
    </span>
  );
}

export const targetOf = (room: RoomClient, account: string) => {
  const { tags, assigned } = room.tags.value;
  return { admin: isAdminOf(tags, assigned, account) };
};

/** Mesmas regras do servidor: tag comum é livre; cargo só com o poder, e nunca nos meus nem nos de um Admin. */
function canSetTag(room: RoomClient, account: string, tag: Tag) {
  const actor = room.actor.value;
  if (tag.fixed) return actor.admin;
  if (!tag.perms) return true;
  if (actor.admin) return true;
  return may(actor, POWERS.ROLES) && (tag.perms & ~actor.perms) === 0
    && account !== room.me.value && !targetOf(room, account).admin;
}

/**
 * Cartão de uma conta: foto, tags e cargos, o volume (para quem está no meu
 * canal de voz) e as ações de moderação que eu posso usar. O meu cartão
 * troca apelido, foto e senha.
 */
export function UserCard({ room, account: id, children, side = "right" }: {
  room: RoomClient; account: string; children: preact.ComponentChildren; side?: "right" | "left" | "top" | "bottom";
}) {
  const account = room.accountOf(id);
  const [zoom, setZoom] = useState(false);
  if (!account) return <>{children}</>;
  const peer = room.peers.value.find((p) => p.id === id) ?? null;
  const self = id === room.me.value;
  const canAdjust = !self && !!peer?.voice && room.voice.channel.value === peer.voice.channel;
  const where = !peer ? "Fora da sala" : account.jailed ? "Na prisão" : peer.voice ? `No canal ${peer.voice.channel}` : peer.share ? "Compartilhando a tela" : "Na sala";
  return (
    <>
    <PhotoDialog room={room} account={account} open={zoom} onOpenChange={setZoom} />
    <Popover>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent side={side} align="start" className="grid max-h-[85dvh] w-76 gap-4 overflow-y-auto p-3" aria-label={`Cartão de ${account.nick}`}>
        <div class="flex items-center gap-3">
          <button type="button" aria-label={`Ver a foto de ${account.nick} ampliada`} title="Ampliar a foto" onClick={() => setZoom(true)}
            class="shrink-0 rounded-sm transition-[filter,transform] hover:brightness-110 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none active:scale-95">
            <Avatar room={room} nick={account.nick} avatar={account.avatar} className="size-14 cursor-zoom-in" />
          </button>
          <div class="min-w-0">
            <p class="truncate font-medium">{account.nick}{self && <span class="font-normal text-muted-foreground"> (você)</span>}</p>
            <p class="truncate text-xs text-muted-foreground">@{account.username} · {where}</p>
            {account.silenced && <p class="text-xs text-destructive">Silenciado pela moderação</p>}
            {account.jailCount > 0 && (
              <p class="text-xs text-muted-foreground">
                Foi para a prisão <b class="text-foreground tabular-nums">{account.jailCount}</b> {account.jailCount === 1 ? "vez" : "vezes"}
              </p>
            )}
          </div>
        </div>
        {self && <Profile room={room} />}
        {!self && (
          <PopoverClose asChild>
            <Button size="sm" variant="secondary" className="justify-self-start"
              onClick={() => room.chat.show(dmChannel(room.me.value, id))}>
              <MessageCircleIcon />Mandar mensagem
            </Button>
          </PopoverClose>
        )}
        <Tags room={room} account={id} />
        {canAdjust && peer && <VoiceVolume room={room} peer={peer} />}
        {!self && <Moderation room={room} account={account} peer={peer} />}
      </PopoverContent>
    </Popover>
    </>
  );
}

/**
 * A foto de perfil ampliada, num modal por cima da sala (em vez de abrir a imagem noutra aba).
 * Fica fora do cartão: o cartão fecha quando o modal abre, e o modal continua.
 */
function PhotoDialog({ room, account, open, onOpenChange }: {
  room: RoomClient; account: Account; open: boolean; onOpenChange(open: boolean): void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(32rem,calc(100vw-2rem))] max-w-none gap-3 p-3 sm:max-w-none">
        <DialogTitle className="px-1 pr-8">{account.nick}</DialogTitle>
        <DialogDescription className="sr-only">Foto de perfil de {account.nick}</DialogDescription>
        <Avatar room={room} nick={account.nick} avatar={account.avatar} className="aspect-square h-auto w-full rounded-md" />
      </DialogContent>
    </Dialog>
  );
}

/** Apelido, foto e senha da minha conta. */
function Profile({ room }: { room: RoomClient }) {
  const me = room.account.value;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [nick, setNick] = useState(me.nick);
  const [password, setPassword] = useState<{ current: string; next: string } | null>(null);
  const run = async (what: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await what();
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não deu certo");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <section class="grid gap-3" aria-label="Sua conta">
      <form class="flex gap-2" onSubmit={(e) => {
        e.preventDefault();
        void run(() => room.request("profile", { nick }), "Apelido trocado");
      }}>
        <Input value={nick} maxLength={NICK_MAX} aria-label="Apelido" className="h-8"
          onInput={(e) => setNick(e.currentTarget.value)} />
        <Button size="sm" type="submit" variant="secondary" disabled={busy || !nick.trim() || nick.trim() === me.nick}>Salvar</Button>
      </form>
      <div class="flex flex-wrap gap-2">
        <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" class="hidden" tabIndex={-1}
          aria-label="Arquivo da foto de perfil"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void run(() => room.setAvatar(file));
          }} />
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => input.current?.click()}>
          <ImageUpIcon />{me.avatar ? "Trocar foto" : "Escolher foto"}
        </Button>
        {me.avatar && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => room.setAvatar(null))}>Remover foto</Button>
        )}
        {!password && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setPassword({ current: "", next: "" })}>
            <KeyRoundIcon />Trocar senha
          </Button>
        )}
      </div>
      {password && (
        <form class="grid gap-2 rounded-md border p-2" onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => room.request("password", password), "Senha trocada")) setPassword(null);
        }}>
          <Input type="password" autoComplete="current-password" placeholder="Senha atual" aria-label="Senha atual" className="h-8"
            value={password.current} onInput={(e) => setPassword({ ...password, current: e.currentTarget.value })} />
          <Input type="password" autoComplete="new-password" placeholder={`Senha nova (${PASSWORD_MIN} ou mais caracteres)`}
            aria-label="Senha nova" minLength={PASSWORD_MIN} className="h-8"
            value={password.next} onInput={(e) => setPassword({ ...password, next: e.currentTarget.value })} />
          <div class="flex gap-2">
            <Button size="sm" type="submit" disabled={busy || !password.current || password.next.length < PASSWORD_MIN}>Trocar senha</Button>
            <Button size="sm" type="button" variant="ghost" onClick={() => setPassword(null)}>Cancelar</Button>
          </div>
        </form>
      )}
    </section>
  );
}

const PALETTE = ["#e5484d", "#f76b15", "#ffc53d", "#46a758", "#12a594", "#0090ff", "#8e4ec6", "#d6409f", "#a39e95"];

function Tags({ room, account }: { room: RoomClient; account: string }) {
  const [picking, setPicking] = useState(false);
  const mine = tagsOf(room, account);
  const set = (tag: number, on: boolean) =>
    room.request("tagSet", { account, tag, on }).catch((e: Error) => toast.error(e.message));
  return (
    <section class="grid gap-2" aria-label="Tags">
      <div class="flex flex-wrap items-center gap-1.5">
        {mine.map((t) => (
          <TagChip key={t.id} tag={t} onRemove={canSetTag(room, account, t) ? () => void set(t.id, false) : undefined} />
        ))}
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          <PlusIcon />Tag
        </Button>
      </div>
      {picking && <TagPicker room={room} account={account} has={new Set(mine.map((t) => t.id))} onToggle={(id, on) => void set(id, on)} />}
    </section>
  );
}

/** Lista das tags e cargos para pôr ou tirar, e o formulário de tag nova. */
function TagPicker({ room, account, has, onToggle }: {
  room: RoomClient; account: string; has: ReadonlySet<number>; onToggle(id: number, on: boolean): void;
}) {
  const tags = room.tags.value.tags;
  const actor = room.actor.value;
  const [editing, setEditing] = useState<Tag | null>(null);
  const remove = async (t: Tag) => {
    if (!confirm(`Apagar a tag "${t.name}" de todo mundo?`)) return;
    await room.request("tagDelete", { id: t.id }).catch((err: Error) => toast.error(err.message));
  };
  /** Mexer na tag em si (nome, cor, poderes, apagar): livre para tag comum; cargo pede o poder. */
  const canEditTag = (t: Tag) => t.fixed ? actor.admin
    : !t.perms || actor.admin || (may(actor, POWERS.ROLES) && (t.perms & ~actor.perms) === 0);
  return (
    <div class="grid gap-2 rounded-md border p-2">
      {tags.length > 0 && (
        <ul class="grid max-h-48 gap-0.5 overflow-y-auto">
          {tags.map((t) => (
            <li key={t.id} class="group flex items-center gap-1">
              <button type="button" role="menuitemcheckbox" aria-checked={has.has(t.id)} disabled={!canSetTag(room, account, t)}
                onClick={() => onToggle(t.id, !has.has(t.id))}
                class="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-1.5 py-1 text-left text-sm enabled:hover:bg-accent disabled:opacity-50">
                <span class="grid size-4 shrink-0 place-items-center">{has.has(t.id) && <CheckIcon className="size-3.5" />}</span>
                {t.perms > 0
                  ? <ShieldIcon aria-hidden className="size-3.5 shrink-0" style={{ color: t.color }} />
                  : <span aria-hidden class="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />}
                <span class="truncate">{t.name}</span>
                {t.perms > 0 && <span class="sr-only">, cargo</span>}
              </button>
              {canEditTag(t) && (
                <span class="flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                  <button type="button" aria-label={`Editar a tag ${t.name}`} title="Editar" onClick={() => setEditing(t)}
                    class="grid size-6 place-items-center rounded-sm text-muted-foreground hover:text-foreground">
                    <PencilIcon className="size-3.5" />
                  </button>
                  {!t.fixed && (
                    <button type="button" aria-label={`Apagar a tag ${t.name}`} title="Apagar a tag de todo mundo" onClick={() => void remove(t)}
                      class="grid size-6 place-items-center rounded-sm text-muted-foreground hover:text-destructive">
                      <Trash2Icon className="size-3.5" />
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <TagForm key={editing?.id ?? "nova"} room={room} tag={editing} onDone={(id) => {
        setEditing(null);
        if (id !== null) onToggle(id, true);
      }} />
    </div>
  );
}

/** Cria uma tag (e põe na pessoa) ou edita uma existente. Poderes só aparecem para quem gerencia cargos. */
function TagForm({ room, tag, onDone }: { room: RoomClient; tag: Tag | null; onDone(created: number | null): void }) {
  const actor = room.actor.value;
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState(tag?.color ?? PALETTE[5]!);
  const [perms, setPerms] = useState(tag?.perms ?? 0);
  const showPowers = !tag?.fixed && may(actor, POWERS.ROLES);
  const submit = async (e: Event) => {
    e.preventDefault();
    try {
      if (tag) {
        await room.request("tagUpdate", { id: tag.id, name, color, perms });
        onDone(null);
      } else {
        const { id } = await room.request("tagCreate", { name, color, perms });
        setName("");
        setPerms(0);
        onDone(id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível salvar a tag");
    }
  };
  return (
    <form class="grid gap-2" onSubmit={submit} aria-label={tag ? `Editar a tag ${tag.name}` : "Tag nova"}>
      {tag && <p class="text-xs text-muted-foreground">Editando “{tag.name}”</p>}
      <Input value={name} maxLength={TAG_NAME_MAX} placeholder="Nome da tag nova" aria-label={tag ? "Nome da tag" : "Nome da tag nova"} className="h-8"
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
      {showPowers && (
        <fieldset class="grid gap-1.5">
          <legend class="mb-1 text-xs text-muted-foreground">Poderes (marque algum para virar cargo)</legend>
          {POWER_LABELS.filter(([bit]) => may(actor, bit)).map(([bit, label, description]) => (
            <div key={bit} class="flex items-start gap-2">
              <Checkbox id={`power-${bit}`} className="mt-0.5" checked={(perms & bit) !== 0}
                onCheckedChange={(v) => setPerms(v === true ? perms | bit : perms & ~bit)} />
              <Label htmlFor={`power-${bit}`} className="grid gap-0 text-sm font-normal" title={description}>{label}</Label>
            </div>
          ))}
        </fieldset>
      )}
      <div class="flex gap-2">
        <Button size="sm" type="submit" className="flex-1" disabled={!name.trim()}>
          {tag ? "Salvar tag" : perms ? "Criar e pôr o cargo" : "Criar e pôr a tag"}
        </Button>
        {tag && <Button size="sm" type="button" variant="ghost" onClick={() => onDone(null)}>Cancelar</Button>}
      </div>
    </form>
  );
}

/** Ações de moderação sobre outra conta, conforme os meus poderes. */
function Moderation({ room, account, peer }: { room: RoomClient; account: Account; peer: Peer | null }) {
  const actor = room.actor.value;
  const target = targetOf(room, account.id);
  const can = (power: number) => may(actor, power, target);
  const [password, setPassword] = useState("");
  const [nick, setNick] = useState(account.nick);
  const act = async (what: () => Promise<unknown>, done: string) => {
    try {
      await what();
      toast.success(done);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não deu certo");
    }
  };
  const rename = () => {
    if (nick.trim() && nick.trim() !== account.nick) {
      void act(() => room.request("rename", { account: account.id, nick }), `Apelido trocado para ${nick.trim()}`);
    }
  };
  const move = can(POWERS.MOVE) && !!peer?.voice;
  const silence = can(POWERS.SILENCE);
  const jail = can(POWERS.MOVE);
  const kick = can(POWERS.KICK) && !!peer;
  const accounts = can(POWERS.ACCOUNTS);
  if (!move && !silence && !jail && !kick && !accounts) return null;
  return (
    <section class="grid gap-2 border-t pt-3" aria-label="Moderação">
      <h3 class="text-xs text-muted-foreground">Moderação</h3>
      {accounts && (
        <form class="flex gap-2" onSubmit={(e) => {
          e.preventDefault();
          rename();
        }}>
          <Input value={nick} maxLength={NICK_MAX} aria-label={`Apelido de ${account.nick}`} className="h-8"
            onInput={(e) => setNick(e.currentTarget.value)} />
          {/* Sem desabilitar: o botão com foco desabilitado joga o foco para fora e fecha a janela de Contas. */}
          <Button size="sm" type="submit" variant="secondary">Trocar apelido</Button>
        </form>
      )}
      {move && (
        <NativeSelect aria-label={`Mover ${account.nick} para`} size="sm" className="w-full" value=""
          onChange={(e) => {
            const v = e.currentTarget.value;
            e.currentTarget.value = "";
            if (!v) return;
            const channel = v === "-" ? null : (v as VoiceChannel);
            void act(() => room.request("move", { account: account.id, channel }),
              channel ? `${account.nick} foi para ${channel}` : `${account.nick} saiu do canal de voz`);
          }}>
          <NativeSelectOption value="">Mover para…</NativeSelectOption>
          {VOICE_CHANNELS.filter((c) => c !== peer!.voice!.channel).map((c) => (
            <NativeSelectOption key={c} value={c}>{c}</NativeSelectOption>
          ))}
          <NativeSelectOption value="-">Fora do canal de voz</NativeSelectOption>
        </NativeSelect>
      )}
      <div class="flex flex-wrap gap-2">
        {jail && (
          <Button size="sm" variant="secondary"
            onClick={() => void act(() => room.request("jail", { account: account.id, on: !account.jailed }),
              account.jailed ? `${account.nick} saiu da prisão` : `${account.nick} foi para a prisão`)}>
            {account.jailed ? <><LockOpenIcon />Soltar da prisão</> : <><GavelIcon />Mandar para a prisão</>}
          </Button>
        )}
        {silence && (
          <Button size="sm" variant="secondary"
            onClick={() => void act(() => room.request("silence", { account: account.id, on: !account.silenced }),
              account.silenced ? `${account.nick} pode falar de novo` : `${account.nick} foi silenciado`)}>
            {account.silenced ? <><MicIcon />Tirar silêncio</> : <><MicOffIcon />Silenciar para todos</>}
          </Button>
        )}
        {kick && (
          <Button size="sm" variant="secondary"
            onClick={() => confirm(`Tirar ${account.nick} da sala? A pessoa vai precisar entrar de novo.`)
              && void act(() => room.request("kick", { account: account.id }), `${account.nick} foi tirado da sala`)}>
            <UserXIcon />Tirar da sala
          </Button>
        )}
        {accounts && (
          <Button size="sm" variant="secondary"
            onClick={() => confirm(`Gerar uma senha nova para ${account.nick}? A senha atual para de funcionar.`)
              && void room.request("resetPassword", { account: account.id }).then((r) => setPassword(r.password), (e: Error) => toast.error(e.message))}>
            <KeyRoundIcon />Gerar senha nova
          </Button>
        )}
        {accounts && (
          <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive"
            onClick={() => confirm(`Remover a conta de ${account.nick}? As mensagens ficam, mas a conta, as tags e os cargos somem.`)
              && void act(() => room.request("removeAccount", { account: account.id }), `Conta de ${account.nick} removida`)}>
            <Trash2Icon />Remover conta
          </Button>
        )}
      </div>
      {password && (
        <div role="status" class="grid gap-1 rounded-md border border-primary/60 p-2 text-sm">
          <span>Senha nova de {account.nick} (aparece só agora):</span>
          <code class="rounded bg-background px-2 py-1 font-mono text-base tracking-wider select-all">{password}</code>
          <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(password).then(() => toast.success("Senha copiada"))}>
            Copiar
          </Button>
        </div>
      )}
    </section>
  );
}

/** Volume da voz de alguém, só para mim: de 0 a 200%, com atalhos para mudo e 100%. */
function VoiceVolume({ room, peer }: { room: RoomClient; peer: Peer }) {
  const [volume, setVolume] = useState(() => storedVoiceVolume(peer.id));
  const [before, setBefore] = useState(1);
  const apply = (v: number) => {
    setVolume(v);
    room.voice.setVolume(peer.id, v);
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
/** Nome e explicação de cada modo de supressão de ruído. */
const NOISE_LABEL: Record<NoiseMode, [string, string]> = {
  gtcrn: ["Forte, com IA (GTCRN)", "Tira teclado, clique de mouse, ventilador e fundo. A voz vai com qualidade de chamada de celular, um pouco menos brilhante."],
  rnnoise: ["Leve, com IA (RNNoise)", "Voz mais cheia, mas deixa passar parte do teclado e dos cliques."],
  browser: ["Só a do navegador", "Mais leve: tira ruído constante, como ventilador, mas deixa passar teclado."],
  off: ["Desligada", "Sua voz vai como o microfone capta."],
};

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
            {globalHotkey.value === "on" ? "Funciona mesmo com o jogo em foco. Enquanto o 3BMP estiver aberto, a tecla não chega ao jogo."
              : globalHotkey.value === "taken" ? "Outro programa já usa essa tecla, então ela só funciona com o 3BMP em foco. Escolha outra."
              : desktop ? "Funciona mesmo com o jogo em foco."
              : "Funciona com a janela do 3BMP em foco. Com o jogo em primeiro plano, o navegador não recebe as teclas."}
            {offerDownload && <> No <a href={DOWNLOAD_URL} class="underline underline-offset-2 hover:text-foreground">app para Windows</a> funciona com o jogo em foco.</>}
          </p>
        </section>
        <div class="grid gap-1.5">
          <Label htmlFor="noise" className="font-normal">Supressão de ruído</Label>
          <NativeSelect id="noise" size="sm" className="w-full" value={room.voice.noiseMode.value}
            onChange={(e) => void room.voice.setNoiseMode(e.currentTarget.value as NoiseMode)}>
            {NOISE_MODES.map((m) => <NativeSelectOption key={m} value={m}>{NOISE_LABEL[m][0]}</NativeSelectOption>)}
          </NativeSelect>
          <span class="text-xs text-muted-foreground">{NOISE_LABEL[room.voice.noiseMode.value][1]}</span>
          {room.voice.channel.value && (
            <div class="flex items-center gap-2 pt-1">
              <Checkbox id="hear-myself" checked={room.voice.hearMyself.value}
                onCheckedChange={(v) => room.voice.setHearMyself(v === true)} />
              <Label htmlFor="hear-myself" className="font-normal">Ouvir minha voz para testar (use fone)</Label>
            </div>
          )}
        </div>
        <div class="flex items-center gap-2">
          <Checkbox id="sounds" checked={sounds.value} onCheckedChange={(v) => setSounds(v === true)} />
          <Label htmlFor="sounds" className="font-normal">Tocar sons quando alguém entra ou sai do seu canal de voz ou manda um aviso</Label>
        </div>
      </PopoverContent>
    </Popover>
  );
}
