import { ActivityIcon, LinkIcon, MegaphoneIcon, MessageSquareIcon, LogOutIcon, MonitorUpIcon, MonitorXIcon } from "lucide-react";
import { useEffect, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TEXT_CHANNEL, type ChatChannel } from "../../shared/protocol";
import type { RoomClient } from "../room";
import { CrestLayout } from "./App";
import { ClosedTile, OwnTile, WatchTile } from "./Tile";
import { Banner, BannerDialog } from "./Banner";
import { ChatPanel } from "./ChatPanel";
import { Avatar, TagDots, UserCard } from "./People";
import { Unread, VoicePanel } from "./VoicePanel";

const canShare = !!navigator.mediaDevices?.getDisplayMedia;
const COLUMNS: Record<number, string> = { 1: "grid-cols-1", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2", 4: "sm:grid-cols-2" };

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

export function RoomView({ room, onLeave }: { room: RoomClient; onLeave(): void }) {
  const [dialog, setDialog] = useState(false);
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
        <Button size="lg" onClick={onLeave}>Voltar ao início</Button>
      </CrestLayout>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      toast.success("Link copiado");
    } catch {
      prompt("Copie o link da sala:", location.href);
    }
  };

  const open = [...watchers.values()];
  const closed = peers.filter((p) => p.id !== me && p.share && !watchers.has(p.id));
  const tiles = open.length + closed.length + (sharing === "off" ? 0 : 1);
  const nickOf = (id: string) => peers.find((p) => p.id === id)?.nick ?? "Alguém";
  const columns = COLUMNS[tiles] ?? (tiles <= 9 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4");

  return (
    <div class="flex h-dvh flex-col">
    <Banner room={room} />
    <div class={`grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)_auto] md:grid-rows-[minmax(0,1fr)_auto] ${chatChannel ? "md:grid-cols-[15rem_minmax(0,1fr)_20rem] xl:grid-cols-[15rem_minmax(0,1fr)_24rem]" : "md:grid-cols-[15rem_minmax(0,1fr)]"}`}>
      <div class="grid min-h-0 max-md:max-h-60">
        <VoicePanel room={room} />
      </div>
      <main class={`grid auto-rows-[minmax(14rem,1fr)] gap-2 overflow-y-auto p-2 sm:auto-rows-[minmax(0,1fr)] ${columns}`}>
        {open.map((w) => (
          <WatchTile key={w.peer} room={room} watcher={w} nick={nickOf(w.peer)} stats={stats}
            share={peers.find((p) => p.id === w.peer)?.share ?? null} />
        ))}
        {closed.map((p) => <ClosedTile key={p.id} nick={p.nick} onOpen={() => room.watch(p.id)} />)}
        {sharing !== "off" && <OwnTile room={room} stats={stats} onSettings={() => setDialog(true)} />}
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
      {chatChannel && <ChatPanel room={room} channel={chatChannel} />}

      <footer class="col-span-full flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t bg-card px-3 py-2">
        <div class="flex min-w-0 flex-[1_1_16rem] items-center gap-4">
        <img src="/icon-64.png" alt="3BMP" width={64} height={64} class="size-8 shrink-0" />
        <ul class="flex min-w-0 items-center gap-x-4 gap-y-1 overflow-x-auto p-1" aria-label={`${peers.length} na sala`}>
          {peers.map((p) => (
            <li key={p.id}>
              <UserCard room={room} peer={p} side="top">
                <button type="button" title={p.id === me ? "Seu perfil" : `Perfil de ${p.nick}`}
                  class="flex items-center gap-2 rounded-md px-1 py-0.5 whitespace-nowrap text-sm hover:bg-accent">
                  <Avatar room={room} nick={p.nick} avatar={p.avatar}
                    className={`size-6 ${p.share ? "ring-2 ring-destructive ring-offset-2 ring-offset-card" : ""}`} />
                  <span>{p.nick}{p.id === me && " (você)"}</span>
                  {p.share && <span class="sr-only">, compartilhando a tela</span>}
                  <TagDots room={room} nick={p.nick} />
                </button>
              </UserCard>
            </li>
          ))}
        </ul>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 max-sm:w-full max-sm:[&>*]:flex-1">
          {showUsage && <UsageMeter {...usage} />}
          <Button variant="ghost" aria-pressed={!!chatChannel} title="Chat" className="aria-pressed:bg-accent"
            onClick={() => room.chat.show(chatChannel ? null : (localStorage.getItem("chatLast") as ChatChannel | null) ?? TEXT_CHANNEL)}>
            <MessageSquareIcon /><span class="max-xl:sr-only">Chat</span><Unread count={room.chat.totalUnread.value} />
          </Button>
          <Button variant="ghost" disabled={status !== "open"} title="Mandar um aviso" onClick={() => setAnnouncing(true)}><MegaphoneIcon /><span class="max-xl:sr-only">Aviso</span></Button>
          <Button variant="ghost" title="Copiar link" onClick={copy}><LinkIcon /><span class="max-xl:sr-only">Copiar link</span></Button>
          <Button variant="ghost" aria-pressed={stats} title="Estatísticas" onClick={() => setStats(!stats)} className="aria-pressed:bg-accent">
            <ActivityIcon /><span class="max-xl:sr-only">Estatísticas</span>
          </Button>
          <Button variant="ghost" title="Sair da sala" onClick={onLeave}><LogOutIcon /><span class="max-xl:sr-only">Sair</span></Button>
          {!canShare ? <span class="px-2 text-sm text-muted-foreground">Este navegador só assiste</span>
            : sharing === "off"
              ? <Button disabled={status !== "open"} onClick={() => setDialog(true)}><MonitorUpIcon />Compartilhar tela</Button>
              : <Button variant="destructive" onClick={() => room.stopSharing()}><MonitorXIcon />Parar de compartilhar</Button>}
        </div>
      </footer>

      {Dialog && <Dialog room={room} open={dialog} onOpenChange={setDialog} />}
      <BannerDialog room={room} open={announcing} onOpenChange={setAnnouncing} />
    </div>
    </div>
  );
}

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
