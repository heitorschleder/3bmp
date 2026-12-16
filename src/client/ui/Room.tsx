import { useState } from "preact/hooks";
import { avatar } from "../bitmap";
import type { RoomClient } from "../room";
import { Wordmark } from "./App";
import { ShareDialog } from "./ShareDialog";
import { ClosedTile, OwnTile, WatchTile } from "./Tile";

const canShare = !!navigator.mediaDevices?.getDisplayMedia;

export function RoomView({ room, onLeave }: { room: RoomClient; onLeave(): void }) {
  const [dialog, setDialog] = useState(false);
  const [stats, setStats] = useState(false);
  const [copied, setCopied] = useState(false);
  const status = room.status.value;
  const me = room.me.value;
  const peers = room.peers.value;
  const watchers = room.watchers.value;
  const sharing = room.sharing.value;

  if (status === "closed") {
    return (
      <main class="entry">
        <h1><Wordmark /></h1>
        <form onSubmit={(e) => { e.preventDefault(); onLeave(); }}>
          <p role="alert">{room.closedReason.value}</p>
          <div><button class="primary">Voltar ao início</button></div>
        </form>
      </main>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt("Copie o link da sala:", location.href);
    }
  };

  const open = [...watchers.values()];
  const closed = peers.filter((p) => p.id !== me && p.share && !watchers.has(p.id));
  const tiles = open.length + closed.length + (sharing === "off" ? 0 : 1);
  const nickOf = (id: string) => peers.find((p) => p.id === id)?.nick ?? "Alguém";

  return (
    <div class="room">
      <main class="stage" data-tiles={Math.min(tiles, 10)}>
        {open.map((w) => (
          <WatchTile key={w.peer} room={room} watcher={w} nick={nickOf(w.peer)} stats={stats}
            share={peers.find((p) => p.id === w.peer)?.share ?? null} />
        ))}
        {closed.map((p) => <ClosedTile key={p.id} nick={p.nick} onOpen={() => room.watch(p.id)} />)}
        {sharing !== "off" && <OwnTile room={room} stats={stats} onSettings={() => setDialog(true)} />}
        {tiles === 0 && status !== "joining" && (
          <div class="empty">
            <h2>Ninguém está compartilhando</h2>
            <p>{peers.length > 1 ? "Comece pela sua tela." : "Mande o link da sala para quem você quer chamar."}</p>
            {peers.length <= 1 && <button onClick={copy}>{copied ? "Link copiado" : "Copiar link"}</button>}
          </div>
        )}
      </main>

      {(room.notice.value || status !== "open") && (
        <div class="notice" role="status">
          {status === "joining" ? "Entrando na sala…"
            : status === "reconnecting" ? "A conexão caiu. Reconectando…"
            : <>
                <span>{room.notice.value}</span>
                <button onClick={() => (room.notice.value = "")}>Fechar</button>
              </>}
        </div>
      )}

      <footer class="bar">
        <ul class="people" aria-label={`${peers.length} na sala`}>
          {peers.map((p) => (
            <li key={p.id} class={p.share ? "sharing" : ""}>
              <img class="avatar" src={avatar(p.nick)} alt="" />
              <span>{p.nick}{p.id === me && " (você)"}</span>
              {p.share && <span class="sr">, compartilhando a tela</span>}
            </li>
          ))}
        </ul>
        <div class="controls">
          <button onClick={copy}>{copied ? "Link copiado" : "Copiar link"}</button>
          <button aria-pressed={stats} onClick={() => setStats(!stats)}>Estatísticas</button>
          <button onClick={onLeave}>Sair</button>
          {!canShare ? <span class="hint">Este navegador só assiste</span>
            : sharing === "off"
              ? <button class="primary" disabled={status !== "open"} onClick={() => setDialog(true)}>Compartilhar tela</button>
              : <button class="stop" onClick={() => room.stopSharing()}>Parar de compartilhar</button>}
        </div>
      </footer>

      {dialog && <ShareDialog room={room} onClose={() => setDialog(false)} />}
    </div>
  );
}
