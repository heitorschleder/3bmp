import { useEffect, useRef, useState } from "preact/hooks";
import type { ShareInfo } from "../../shared/protocol";
import { avatar } from "../bitmap";
import type { RoomClient } from "../room";
import { useStats, type Stats } from "../stats";
import type { Watcher } from "../watcher";

export function ClosedTile({ nick, onOpen }: { nick: string; onOpen(): void }) {
  return (
    <section class="tile closed">
      <img class="avatar big" src={avatar(nick)} alt="" />
      <p><b>{nick}</b> está compartilhando a tela</p>
      <button class="primary" onClick={onOpen}>Assistir</button>
    </section>
  );
}

export function OwnTile({ room, stats, onSettings }: { room: RoomClient; stats: boolean; onSettings(): void }) {
  const data = useStats(() => room.publisher?.pc, stats);
  const viewers = room.viewers.value;
  const live = room.sharing.value === "live";
  return (
    <section class="tile own">
      <h2>{live ? "Você está compartilhando" : "Conectando sua transmissão…"}</h2>
      {live && (
        <p>
          {viewers.length
            ? `Assistindo agora: ${viewers.map((v) => v.nick).join(", ")}`
            : "Ninguém abriu sua tela ainda. A transmissão fica em espera e quase não gasta nada."}
        </p>
      )}
      <button onClick={onSettings}>Mudar qualidade</button>
      {stats && <StatsPanel data={data} sending />}
    </section>
  );
}

export function WatchTile({ room, watcher, nick, share, stats }: {
  room: RoomClient; watcher: Watcher; nick: string; share: ShareInfo | null; stats: boolean;
}) {
  const tile = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);
  const stream = watcher.stream.value;
  const status = watcher.status.value;
  const data = useStats(() => watcher.pc, stats);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    el.srcObject = stream;
    if (!stream) return;
    el.play().catch((e) => {
      // Sem gesto recente o navegador bloqueia o som: mostra a imagem e deixa o som a um clique.
      if (e.name !== "NotAllowedError") return;
      setMuted(true);
      el.muted = true;
      void el.play().catch(() => {});
    });
  }, [stream]);

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (tile.current?.requestFullscreen) void tile.current.requestFullscreen();
    else (video.current as any)?.webkitEnterFullscreen?.();
  };
  const pip = () => {
    if (document.pictureInPictureElement === video.current) void document.exitPictureInPicture();
    else void video.current?.requestPictureInPicture().catch(() => {});
  };

  return (
    <section class="tile watch" ref={tile} aria-label={`Tela de ${nick}`}>
      <video ref={video} playsInline muted={muted} onDblClick={fullscreen} />
      {status !== "playing" && (
        <div class="cover">
          {status === "failed" ? (
            <>
              <p role="alert">Não foi possível abrir a tela de {nick}. {watcher.error.value}</p>
              <button class="primary" onClick={() => room.retry(watcher.peer)}>Tentar de novo</button>
            </>
          ) : <p>{share ? `Abrindo a tela de ${nick}…` : `${nick} parou de compartilhar. Esperando voltar…`}</p>}
        </div>
      )}
      {stats && <StatsPanel data={data} />}
      <div class="overlay">
        <b>{nick}</b>
        {share?.light && (
          <button aria-pressed={watcher.layer.value === "h"}
            onClick={() => void watcher.setLayer(watcher.layer.value === "h" ? "f" : "h")}>Versão leve</button>
        )}
        {share?.audio && <button onClick={() => setMuted(!muted)}>{muted ? "Ativar som" : "Silenciar"}</button>}
        {document.pictureInPictureEnabled && <button onClick={pip}>Janela flutuante</button>}
        <button onClick={fullscreen}>Tela cheia</button>
        <button onClick={() => room.unwatch(watcher.peer)}>Fechar</button>
      </div>
    </section>
  );
}

function StatsPanel({ data, sending }: { data: Stats | null; sending?: boolean }) {
  if (!data) return <dl class="stats"><dt>Medindo…</dt></dl>;
  const rows: [string, string][] = [
    ["Imagem", data.size ? `${data.size}, ${data.fps} fps` : "sem imagem"],
    [sending ? "Envio" : "Recepção", `${data.mbps.toFixed(1).replace(".", ",")} Mbps`],
    ["Codec", data.codec],
    [sending ? "Codificação" : "Decodificação",
      data.hardware === null ? data.engine || "não informado" : data.hardware ? "por hardware" : "por software"],
  ];
  if (data.rtt !== null) rows.push(["Latência de rede", `${data.rtt} ms`]);
  if (data.limited) rows.push(["Limitado por", data.limited]);
  return (
    <dl class="stats">
      {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}
