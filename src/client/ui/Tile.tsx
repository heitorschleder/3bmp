import {
  FeatherIcon, FocusIcon, MaximizeIcon, Minimize2Icon, PictureInPicture2Icon, SlidersHorizontalIcon, Volume1Icon, Volume2Icon, VolumeXIcon, XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import type { ShareInfo } from "../../shared/protocol";
import { avatar } from "../bitmap";
import { storedSendVolume } from "../publisher";
import type { RoomClient } from "../room";
import { useStats, type Stats } from "../stats";
import type { Watcher } from "../watcher";

const TILE = "tile relative min-h-0 overflow-hidden rounded-lg border bg-card [contain:strict]";
const CENTER = "flex flex-col items-center justify-center gap-4 p-6 text-center";

/**
 * Lugar da tela com uma em foco: a focada ocupa a linha de cima inteira, as outras viram miniaturas
 * embaixo. Sem foco, todas dividem o espaço igualmente.
 */
export type Place = "grid" | "focus" | "thumb";
const PLACE: Record<Place, string> = {
  grid: "",
  focus: "col-[1/-1] row-start-1",
  thumb: "row-start-2 w-full max-w-72 justify-self-center",
};

export function ClosedTile({ nick, onOpen, place = "grid" }: { nick: string; onOpen(): void; place?: Place }) {
  const thumb = place === "thumb";
  return (
    <section class={`${TILE} ${CENTER} ${PLACE[place]} ${thumb ? "gap-2 p-2" : ""}`}>
      <img src={avatar(nick)} alt="" class={`pixelated rounded-sm ${thumb ? "size-8" : "size-16"}`} />
      <p class={thumb ? "text-xs" : ""}><b>{nick}</b> está compartilhando a tela</p>
      <Button onClick={onOpen}>Assistir</Button>
    </section>
  );
}

export function OwnTile({ room, stats, onSettings, place = "grid" }: {
  room: RoomClient; stats: boolean; onSettings(): void; place?: Place;
}) {
  const data = useStats(() => room.publisher?.pc, stats);
  const viewers = room.viewers.value;
  const live = room.sharing.value === "live";
  if (place === "thumb") {
    return (
      <section class={`${TILE} ${CENTER} ${PLACE.thumb} gap-1 p-2`}>
        <p class="text-sm font-medium">{live ? "Você está compartilhando" : "Conectando sua transmissão…"}</p>
        {live && <p class="text-xs text-muted-foreground">{viewers.length ? `${viewers.length} assistindo` : "Ninguém assistindo"}</p>}
      </section>
    );
  }
  return (
    <section class={`${TILE} ${CENTER}`}>
      <h2 class="font-display text-3xl tracking-wide">{live ? "Você está compartilhando" : "Conectando sua transmissão…"}</h2>
      {live && (
        <p class="max-w-md text-balance text-muted-foreground">
          {viewers.length
            ? `Assistindo agora: ${viewers.map((v) => v.nick).join(", ")}`
            : "Ninguém abriu sua tela ainda. A transmissão fica em espera e quase não gasta nada."}
        </p>
      )}
      <Button variant="secondary" onClick={onSettings}><SlidersHorizontalIcon />Mudar qualidade</Button>
      {room.publisher?.hasAudio && <SendVolume room={room} />}
      {stats && <StatsPanel data={data} sending />}
    </section>
  );
}

/** Volume do som que sai na transmissão: vale para todos que assistem. */
function SendVolume({ room }: { room: RoomClient }) {
  const [volume, setVolume] = useState(storedSendVolume);
  const change = (v: number) => {
    setVolume(v);
    room.publisher?.setVolume(v);
  };
  const percent = Math.round(volume * 100);
  return (
    <div class="grid w-full max-w-xs gap-1.5">
    <span class="text-sm text-muted-foreground" aria-hidden>Volume do som para quem assiste</span>
    <div class="flex items-center gap-3">
      <span class="text-muted-foreground [&>svg]:size-5" aria-hidden>
        {volume === 0 ? <VolumeXIcon /> : volume < 0.5 ? <Volume1Icon /> : <Volume2Icon />}
      </span>
      <input type="range" min={0} max={1} step={0.05} value={volume}
        aria-label="Volume da transmissão" aria-valuetext={`${percent}%`}
        onInput={(e) => change(Number(e.currentTarget.value))}
        class="h-1.5 flex-1 cursor-pointer accent-primary" />
      <span class="w-10 text-right text-sm tabular-nums">{percent}%</span>
    </div>
    </div>
  );
}

export function WatchTile({ room, watcher, nick, share, stats, place = "grid", onFocus }: {
  room: RoomClient; watcher: Watcher; nick: string; share: ShareInfo | null; stats: boolean;
  place?: Place;
  /** Pôr esta tela em foco (`true`) ou voltar a dividir igualmente (`false`). Ausente com uma tela só. */
  onFocus?(on: boolean): void;
}) {
  const thumb = place === "thumb";
  const tile = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(() => storedVolume(nick));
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

  useEffect(() => {
    if (video.current) video.current.volume = volume;
  }, [volume, stream]);

  const changeVolume = (v: number) => {
    setVolume(v);
    setMuted(v === 0);
    if (v > 0) localStorage.setItem(`volume:${nick}`, String(v));
  };
  const silent = muted || volume === 0;
  const toggleMute = () => {
    // Voltar do zero pelo botão devolve um volume audível.
    if (silent && volume === 0) changeVolume(storedVolume(nick) || 1);
    else setMuted(!muted);
  };

  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (tile.current?.requestFullscreen) void tile.current.requestFullscreen();
    else (video.current as any)?.webkitEnterFullscreen?.();
  };
  const pip = () => {
    if (document.pictureInPictureElement === video.current) void document.exitPictureInPicture();
    else void video.current?.requestPictureInPicture().catch(() => {});
  };
  const light = watcher.layer.value === "h";

  return (
    <section class={`${TILE} bg-black ${PLACE[place]}`} ref={tile} aria-label={`Tela de ${nick}`}>
      {/* Miniatura: um clique na imagem põe esta tela em foco. */}
      <video ref={video} playsInline muted={muted} onDblClick={fullscreen} onClick={thumb ? () => onFocus?.(true) : undefined}
        class={`block size-full object-contain ${thumb ? "cursor-pointer" : ""}`} />
      {status !== "playing" && (
        <div class={`absolute inset-0 bg-card ${CENTER}`}>
          {status === "failed" ? (
            <>
              <p role="alert" class="max-w-md text-balance">Não foi possível abrir a tela de {nick}. {watcher.error.value}</p>
              <Button onClick={() => room.retry(watcher.peer)}>Tentar de novo</Button>
            </>
          ) : <p class="text-muted-foreground">{share ? `Abrindo a tela de ${nick}…` : `${nick} parou de compartilhar. Esperando voltar…`}</p>}
        </div>
      )}
      {stats && <StatsPanel data={data} />}
      <div class={`tile-controls absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/90 to-black/0 transition-opacity ${thumb ? "p-1 pt-6" : "p-2 pt-8"}`}>
        <b class="mr-auto truncate px-1.5 text-sm">{nick}</b>
        {onFocus && (place === "focus"
          ? <Control label="Sair do foco" pressed onClick={() => onFocus(false)}><Minimize2Icon /></Control>
          : <Control label={`Pôr a tela de ${nick} em foco`} onClick={() => onFocus(true)}><FocusIcon /></Control>)}
        {!thumb && share?.light && (
          <Control label="Versão leve" pressed={light} onClick={() => void watcher.setLayer(light ? "f" : "h")}>
            <FeatherIcon />
          </Control>
        )}
        {!thumb && share?.audio && (
          <div class="flex items-center">
            <Control label={silent ? "Ativar som" : "Silenciar"} onClick={toggleMute}>
              {silent ? <VolumeXIcon /> : volume < 0.5 ? <Volume1Icon /> : <Volume2Icon />}
            </Control>
            <input type="range" min={0} max={1} step={0.05} value={silent ? 0 : volume}
              aria-label={`Volume de ${nick}`} aria-valuetext={`${Math.round((silent ? 0 : volume) * 100)}%`}
              onInput={(e) => changeVolume(Number(e.currentTarget.value))}
              class="mr-1 h-1.5 w-16 cursor-pointer accent-primary sm:w-24" />
          </div>
        )}
        {!thumb && document.pictureInPictureEnabled && <Control label="Janela flutuante" onClick={pip}><PictureInPicture2Icon /></Control>}
        {!thumb && <Control label="Tela cheia" onClick={fullscreen}><MaximizeIcon /></Control>}
        <Control label="Fechar" onClick={() => room.unwatch(watcher.peer)}><XIcon /></Control>
      </div>
    </section>
  );
}

/** Volume escolhido da última vez para essa pessoa. */
function storedVolume(nick: string) {
  const v = Number(localStorage.getItem(`volume:${nick}`) ?? 1);
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 1;
}

function Control({ label, pressed, onClick, children }: {
  label: string; pressed?: boolean; onClick(): void; children: preact.ComponentChildren;
}) {
  return (
    <Button variant="ghost" size="icon" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick}
      className="hover:bg-white/15 aria-pressed:bg-primary aria-pressed:text-primary-foreground">
      {children}
    </Button>
  );
}

function StatsPanel({ data, sending }: { data: Stats | null; sending?: boolean }) {
  const rows: [string, string][] = !data ? [["Medindo…", ""]] : [
    ["Imagem", data.size ? `${data.size}, ${data.fps} fps` : "sem imagem"],
    [sending ? "Envio" : "Recepção", `${data.mbps.toFixed(1).replace(".", ",")} Mbps`],
    ["Codec", data.codec],
    [sending ? "Codificação" : "Decodificação",
      data.hardware === null ? data.engine || "não informado" : data.hardware ? "por hardware" : "por software"],
    ...(data.rtt !== null ? [["Latência de rede", `${data.rtt} ms`] as [string, string]] : []),
    ...(data.limited ? [["Limitado por", data.limited] as [string, string]] : []),
  ];
  return (
    <dl class="pointer-events-none absolute top-2 left-2 grid grid-cols-[auto_auto] gap-x-4 rounded-md bg-black/80 px-3 py-2 text-left text-xs tabular-nums">
      {rows.map(([k, v]) => (
        <div key={k} class="contents"><dt class="text-muted-foreground">{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}
