import { ActivityIcon, HashIcon, LinkIcon, MegaphoneIcon, MessageSquareIcon, LogOutIcon, MonitorIcon, MonitorUpIcon, MonitorXIcon, SpadeIcon, UsersIcon, UsersRoundIcon, XIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TEXT_CHANNEL, isDm, type ChatChannel } from "../../shared/protocol";
import { POWERS, may } from "../../shared/powers";
import { AccountsDialog } from "./Accounts";
import { AppInvite } from "./AppInvite";
import type { RoomClient } from "../room";
import { CrestLayout } from "./App";
import { ClosedTile, OwnTile, WatchTile } from "./Tile";
import { Banner, BannerDialog } from "./Banner";
import { ChatPanel, channelLabel } from "./ChatPanel";
import { MemberList } from "./Members";
import { Unread, VoicePanel } from "./VoicePanel";
import { CasinoLazy } from "./CasinoLazy";
import { casinoAsked, casinoOpen } from "../casino/open";

const canShare = !!navigator.mediaDevices?.getDisplayMedia;
// Em tela de pé (monitor girado), até três telas ficam uma embaixo da outra para aproveitar a altura.
const COLUMNS: Record<number, string> = { 1: "grid-cols-1", 2: "landscape:sm:grid-cols-2", 3: "landscape:sm:grid-cols-2", 4: "sm:grid-cols-2" };

type ShareDialogType = typeof import("./ShareDialog").ShareDialog;
let shareDialog: Promise<ShareDialogType> | null = null;

/** A janela de compartilhar só é baixada quando alguém a abre: quem só assiste não paga por ela. */
function useShareDialog(wanted: boolean) {
  const [component, setComponent] = useState<ShareDialogType | null>(null);
  useEffect(() => {
    if (!wanted || component) return;
    shareDialog ??= import("./ShareDialog").then((m) => m.ShareDialog);
    shareDialog.then((c) => setComponent(() => c), () => {
      shareDialog = null;
      toast.error("Não foi possível abrir as opções. Verifique a internet e tente de novo.");
    });
  }, [wanted]);
  return component;
}

export function RoomView({ room, onLeave, onRejoin }: { room: RoomClient; onLeave(): void; onRejoin(): void }) {
  const [dialog, setDialog] = useState(false);
  const [accounts, setAccounts] = useState(false);
  const Dialog = useShareDialog(dialog);
  const [stats, setStats] = useState(false);
  const [announcing, setAnnouncing] = useState(false);
  const status = room.status.value;
  const notice = room.notice.value;
  const me = room.me.value;
  const peers = room.peers.value;
  const watchers = room.watchers.value;
  const sharing = room.sharing.value;
  const usage = room.usage.value;
  const showUsage = usage && (stats || usage.used >= usage.limit * 0.8);
  const chatChannel = room.chat.open.value;
  // Lista de membros à direita: o botão do rodapé esconde e mostra. Começa aberta, menos no celular.
  const [members, setMembers] = useState(() => {
    const saved = localStorage.getItem("membersOpen");
    return saved ? saved === "1" : matchMedia("(min-width: 48rem)").matches;
  });
  const toggleMembers = () => {
    localStorage.setItem("membersOpen", members ? "0" : "1");
    setMembers(!members);
  };
  // O centro mostra uma coisa por vez: as telas, o chat aberto ou a mesa do Cassino.
  const casino = casinoOpen.value;
  const [view, setView] = useState<"screens" | "chat" | "casino">(casino ? "casino" : "screens");
  // Fechar o chat não tira a mesa da frente.
  useLayoutEffect(() => setView((v) => (chatChannel ? "chat" : v === "chat" ? "screens" : v)), [chatChannel]);
  const asked = casinoAsked.value;
  const lastAsked = useRef(asked);
  useLayoutEffect(() => {
    if (asked !== lastAsked.current) setView("casino");
    lastAsked.current = asked;
  }, [asked]);
  const watching = (sharing === "off" ? 0 : 1) + watchers.size;
  // Tela em foco (id de quem compartilha): ocupa o centro, e as outras viram miniaturas embaixo.
  const [focusOn, setFocusOn] = useState<string | null>(null);
  const focus = focusOn && watchers.has(focusOn) ? focusOn : null;
  const lastWatchers = useRef<ReadonlySet<string>>(new Set(watchers.keys()));
  useLayoutEffect(() => {
    // Com uma tela em foco, abrir outra (pela lista) põe a nova em foco.
    const opened = [...watchers.keys()].find((id) => !lastWatchers.current.has(id));
    if (opened && focus) setFocusOn(opened);
    lastWatchers.current = new Set(watchers.keys());
  }, [watchers]);
  // Miniaturas vão na versão leve (quando quem compartilha oferece), e a tela em foco fica com a banda.
  // Só volta para a cheia o que o foco baixou: a escolha manual de "Versão leve" fica como está.
  const lowered = useRef(new Set<string>());
  useEffect(() => {
    for (const w of watchers.values()) {
      const light = !!peers.find((p) => p.id === w.peer)?.share?.light;
      if (focus && w.peer !== focus && light && w.layer.value === "f") {
        void w.setLayer("h");
        lowered.current.add(w.peer);
      } else if ((!focus || w.peer === focus) && lowered.current.has(w.peer)) {
        lowered.current.delete(w.peer);
        if (w.layer.value === "h") void w.setLayer("f");
      }
    }
  }, [focus, watchers, peers]);
  const lastWatching = useRef(watching);
  useLayoutEffect(() => {
    // Abrir uma tela (a de alguém ou a sua) traz as telas de volta para o centro.
    if (watching > lastWatching.current) setView("screens");
    lastWatching.current = watching;
  }, [watching]);

  useEffect(() => {
    if (!notice) return;
    toast.error(notice);
    room.notice.value = "";
  }, [notice]);

  const audioFailed = room.audioFailed.value;
  useEffect(() => {
    if (!audioFailed) return;
    room.audioFailed.value = null;
    const { kind, settings } = audioFailed;
    if (kind === "device") {
      toast.error("A entrada de áudio escolhida não abriu", {
        description: "Confira se ela está ligada e se o navegador tem permissão de usar o microfone, ou escolha outra.",
        id: "audio-failed", duration: 30_000,
        action: { label: "Escolher a fonte do som", onClick: () => setDialog(true) },
      });
    } else if (!settings.plainAudio) {
      toast.error("O computador não liberou o som do sistema", {
        description: "Tente de novo pedindo o som de outro jeito. Escolha a tela inteira e ligue \"Compartilhar áudio do sistema\".",
        id: "audio-failed", duration: 60_000,
        action: { label: "Tentar de outro jeito", onClick: () => void room.share({ ...settings, plainAudio: true }) },
      });
    } else {
      toast.error("O computador recusou o som do sistema de novo", {
        description: "Para enviar o som mesmo assim, escolha em \"De onde vem o som\" uma entrada como CABLE Output (VB-Cable).",
        id: "audio-failed", duration: 60_000,
        action: { label: "Escolher a fonte do som", onClick: () => setDialog(true) },
      });
    }
  }, [audioFailed]);

  const mention = room.mention.value;
  useEffect(() => {
    if (!mention) return;
    room.mention.value = null;
    const who = room.accountOf(mention.author)?.nick ?? mention.nick;
    toast(isDm(mention.channel) ? `Mensagem privada de ${who}` : `${who} marcou você em ${channelLabel(mention.channel, room)}`, {
      description: short(room.readable(mention.text)) || "Enviou um arquivo",
      id: `marcacao-${mention.id}`, duration: 15_000,
      action: { label: "Ver", onClick: () => room.chat.show(mention.channel) },
    });
  }, [mention]);

  const warning = room.warning.value;
  useEffect(() => {
    if (!warning) return;
    toast.warning(warning, { duration: 12_000 });
    room.warning.value = "";
  }, [warning]);

  useEffect(() => {
    if (status === "reconnecting") toast.loading("A conexão caiu. Reconectando…", { id: "conn", duration: Infinity });
    else toast.dismiss("conn");
  }, [status]);

  if (status === "closed") {
    return (
      <CrestLayout>
        <p role="alert" class="text-lg">{room.closedReason.value}</p>
        <Button size="lg" onClick={onRejoin}>Entrar de novo</Button>
      </CrestLayout>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.origin);
      toast.success("Link copiado");
    } catch {
      prompt("Copie o link da sala:", location.origin);
    }
  };

  const open = [...watchers.values()];
  const closed = peers.filter((p) => p.id !== me && p.share && !watchers.has(p.id));
  const tiles = open.length + closed.length + (sharing === "off" ? 0 : 1);
  const nickOf = (id: string) => peers.find((p) => p.id === id)?.nick ?? "Alguém";
  const at = view === "casino" && !casino ? "screens" : view;
  const chatShown = !!chatChannel && (at === "chat" || (tiles === 0 && at !== "casino"));
  // Sem telas nem chat, a mesa aberta ocupa o centro.
  const casinoShown = casino && (at === "casino" || (tiles === 0 && !chatShown));
  const toggleChat = () => {
    if (chatShown) room.chat.show(null);
    else if (chatChannel) setView("chat");
    else room.chat.show((localStorage.getItem("chatLast") as ChatChannel | null) ?? TEXT_CHANNEL);
  };
  const focused = !!focus && tiles > 1;
  const placeOf = (id: string) => (!focused ? "grid" : id === focus ? "focus" : "thumb");
  const columns = COLUMNS[tiles] ?? (tiles <= 9 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4");

  return (
    <div class="flex h-dvh flex-col">
    <Banner room={room} />
    <div class={`grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)_auto] md:grid-rows-[minmax(0,1fr)_auto] ${members ? "md:grid-cols-[15rem_minmax(0,1fr)_16rem]" : "md:grid-cols-[15rem_minmax(0,1fr)]"}`}>
      <div class="grid min-h-0 min-w-0 max-md:max-h-[42dvh]">
        <VoicePanel room={room} />
      </div>
      <div class="flex min-h-0 flex-col">
      {/* Com a mesa aberta as abas aparecem sempre (até no celular): é nelas que se fecha a mesa. */}
      {(casino || (chatChannel && tiles > 0)) && (
        <div role="tablist" aria-label="O que ver" class={`flex gap-1 border-b bg-card px-2 pt-2 ${casino ? "" : "max-md:hidden"}`}>
          {tiles > 0 && (
            <CenterTab selected={!chatShown && !casinoShown} onSelect={() => setView("screens")}>
              <MonitorIcon />Telas <span class="tabular-nums text-muted-foreground">({tiles})</span>
            </CenterTab>
          )}
          {chatChannel && (
            <CenterTab selected={chatShown} onSelect={() => setView("chat")}>
              <HashIcon />{channelLabel(chatChannel, room)}
            </CenterTab>
          )}
          {casino && (
            <div class="flex items-center gap-0.5">
              <CenterTab selected={casinoShown} onSelect={() => setView("casino")}>
                <SpadeIcon />Mesa
              </CenterTab>
              <button type="button" aria-label="Fechar a mesa" title="Fechar a mesa" onClick={() => (casinoOpen.value = false)}
                class="grid size-6 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground">
                <XIcon className="size-3.5" aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
      <main hidden={chatShown || casinoShown}
        style={focused ? { gridTemplateColumns: `repeat(${tiles - 1}, minmax(0, 1fr))`, gridTemplateRows: "minmax(0, 1fr) 9rem" } : undefined}
        class={focused ? "grid min-h-0 flex-1 gap-2 overflow-hidden p-2" : `grid min-h-0 flex-1 auto-rows-[minmax(14rem,1fr)] gap-2 overflow-y-auto p-2 sm:auto-rows-[minmax(0,1fr)] ${columns}`}>
        {open.map((w) => (
          <WatchTile key={w.peer} room={room} watcher={w} nick={nickOf(w.peer)} stats={stats}
            share={peers.find((p) => p.id === w.peer)?.share ?? null}
            place={placeOf(w.peer)} onFocus={tiles > 1 ? (on) => setFocusOn(on ? w.peer : null) : undefined} />
        ))}
        {closed.map((p) => <ClosedTile key={p.id} nick={p.nick} onOpen={() => room.watch(p.id)} place={placeOf(p.id)} />)}
        {sharing !== "off" && <OwnTile room={room} stats={stats} onSettings={() => setDialog(true)} place={placeOf(me)} />}
        {tiles === 0 && (
          <div class="col-span-full flex flex-col items-center justify-center gap-4 p-6 text-center">
            <img src="/crest.webp" alt="" width={640} height={674} class="w-40 opacity-60" />
            {status === "joining" ? <p class="text-muted-foreground">Entrando na sala…</p> : (
              <>
                <h2 class="font-display text-3xl tracking-wide">Ninguém está compartilhando</h2>
                <p class="max-w-md text-balance text-muted-foreground">
                  {peers.length > 1 ? "Comece pela sua tela." : "Mande o link da sala para quem você quer chamar."}
                </p>
                {peers.length <= 1 && <Button variant="secondary" onClick={copy}><LinkIcon />Copiar link</Button>}
              </>
            )}
          </div>
        )}
      </main>
      {chatShown && <ChatPanel room={room} channel={chatChannel} />}
      {casino && (
        // Continua montada atrás das outras abas.
        <div hidden={!casinoShown} class="flex min-h-0 flex-1 flex-col"><CasinoLazy room={room} /></div>
      )}
      </div>
      {members && (
        // No celular a lista abre por cima, encostada à direita.
        <aside aria-label="Membros"
          class="min-h-0 overflow-y-auto border-l bg-card max-md:fixed max-md:inset-y-0 max-md:right-0 max-md:z-40 max-md:w-72 max-md:shadow-xl">
          <div class="flex items-center justify-between border-b px-3 py-2 md:hidden">
            <h2 class="font-medium">Membros</h2>
            <Button variant="ghost" size="icon" aria-label="Fechar os membros" onClick={toggleMembers}><XIcon /></Button>
          </div>
          <MemberList room={room} />
        </aside>
      )}

      <footer class="col-span-full flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t bg-card px-3 py-2">
        <AppInvite />
        <div class="flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:[&>*]:flex-1">
          {showUsage && <UsageMeter {...usage} />}
          <Button variant="ghost" aria-pressed={chatShown} title="Chat" className="aria-pressed:bg-accent" onClick={toggleChat}>
            <MessageSquareIcon /><span class="max-xl:sr-only">Chat</span><Unread count={room.chat.totalUnread.value} />
          </Button>
          <Button variant="ghost" disabled={status !== "open"} title="Mandar um aviso" onClick={() => setAnnouncing(true)}><MegaphoneIcon /><span class="max-xl:sr-only">Aviso</span></Button>
          <Button variant="ghost" aria-pressed={members} title={members ? "Esconder os membros" : "Mostrar os membros"}
            className="aria-pressed:bg-accent" onClick={toggleMembers}>
            <UsersRoundIcon /><span class="max-xl:sr-only">Membros</span>
          </Button>
          <Button variant="ghost" aria-pressed={stats} title="Estatísticas" onClick={() => setStats(!stats)} className="aria-pressed:bg-accent">
            <ActivityIcon /><span class="max-xl:sr-only">Estatísticas</span>
          </Button>
          {may(room.actor.value, POWERS.ACCOUNTS) && (
            <Button variant="ghost" title="Contas do grupo" onClick={() => setAccounts(true)}><UsersIcon /><span class="max-xl:sr-only">Contas</span></Button>
          )}
          <Button variant="ghost" title="Sair da conta" onClick={onLeave}><LogOutIcon /><span class="max-xl:sr-only">Sair</span></Button>
          {!canShare ? <span class="px-2 text-sm text-muted-foreground">Este navegador só assiste</span>
            : sharing === "off"
              ? <Button disabled={status !== "open" || room.account.value.jailed} title={room.account.value.jailed ? "Na prisão não dá para compartilhar a tela" : undefined}
                  onClick={() => setDialog(true)}><MonitorUpIcon />Compartilhar tela</Button>
              : <Button variant="destructive" onClick={() => room.stopSharing()}><MonitorXIcon />Parar de compartilhar</Button>}
        </div>
      </footer>

      {Dialog && <Dialog room={room} open={dialog} onOpenChange={setDialog} />}
      <BannerDialog room={room} open={announcing} onOpenChange={setAnnouncing} />
      <AccountsDialog room={room} open={accounts} onOpenChange={setAccounts} />
    </div>
    </div>
  );
}

function CenterTab({ selected, onSelect, children }: { selected: boolean; onSelect(): void; children: preact.ComponentChildren }) {
  return (
    <button type="button" role="tab" aria-selected={selected} onClick={onSelect}
      class="-mb-px flex items-center gap-1.5 rounded-t-md border border-transparent px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground aria-selected:border-border aria-selected:border-b-card aria-selected:bg-background aria-selected:text-foreground [&>svg]:size-4">
      {children}
    </button>
  );
}

const short = (text: string) => (text.length > 140 ? `${text.slice(0, 140)}…` : text);

const gb = (bytes: number) => (bytes / 1e9).toLocaleString("pt-BR", { maximumFractionDigits: bytes < 1e10 ? 1 : 0 });

/** Quanto da franquia mensal já foi usado. Aparece com as estatísticas ou quando passa de 80%. */
function UsageMeter({ used, limit, resets }: { used: number; limit: number; resets: string }) {
  const [, month, day] = resets.split("-");
  const over = used >= limit;
  return (
    <span class={`px-2 text-sm ${over ? "text-destructive" : "text-muted-foreground"}`}
      title={`Volta a zero em ${day}/${month}`}>
      {over ? "Limite do mês atingido" : `Tráfego do mês: ${gb(used)} de ${gb(limit)} GB`}
    </span>
  );
}
