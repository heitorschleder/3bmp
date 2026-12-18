import { useEffect, useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cleanNick, NICK_MAX, ROOM_ID } from "../../shared/protocol";
import { avatar } from "../bitmap";
import { RoomClient } from "../room";
import { RoomView } from "./Room";

const roomFromUrl = () => {
  const id = location.pathname.match(/^\/s\/([^/]+)\/?$/)?.[1];
  return id && ROOM_ID.test(id) ? id : null;
};

async function createRoom(password: string): Promise<string> {
  const res = await fetch("/api/rooms", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  }).catch(() => null);
  if (!res) throw new Error("Sem conexão com o servidor. Verifique a internet e tente de novo.");
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!data.id) throw new Error(data.error ?? "Não foi possível criar a sala. Tente de novo.");
  return data.id;
}

export function App() {
  const [roomId, setRoomId] = useState(roomFromUrl);
  const [room, setRoom] = useState<RoomClient | null>(null);

  useEffect(() => {
    const sync = () => {
      setRoomId(roomFromUrl());
      setRoom(null);
    };
    addEventListener("popstate", sync);
    return () => removeEventListener("popstate", sync);
  }, []);
  useEffect(() => (room ? () => room.leave() : undefined), [room]);

  const enter = async (nick: string, password: string) => {
    let id = roomId;
    if (!id) {
      id = await createRoom(password);
      history.pushState(null, "", `/s/${id}`);
      setRoomId(id);
    }
    setRoom(new RoomClient(id, nick));
  };
  const leave = () => {
    history.pushState(null, "", "/");
    setRoomId(null);
    setRoom(null);
  };

  return room ? <RoomView room={room} onLeave={leave} /> : <Entry joining={!!roomId} onEnter={enter} />;
}

/** Tela com o brasão: entrada e avisos de fim de sala. */
export function CrestLayout({ children }: { children: preact.ComponentChildren }) {
  return (
    <main class="mx-auto grid min-h-full max-w-6xl items-center gap-8 px-6 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-16 lg:px-12">
      <img
        src="/crest.webp" width={640} height={674} fetchpriority="high"
        alt="Brasão do 3º Batalhão Marreta Preta"
        class="mx-auto w-full max-w-64 sm:max-w-80 lg:max-w-[34rem]"
      />
      <div class="grid gap-6">
        <hgroup>
          <h1 class="font-display text-6xl leading-none tracking-wide">3BMP</h1>
          <p class="mt-1 text-muted-foreground">3º Batalhão Marreta Preta</p>
        </hgroup>
        {children}
      </div>
    </main>
  );
}

function Entry({ joining, onEnter }: { joining: boolean; onEnter(nick: string, password: string): Promise<void> }) {
  const [nick, setNick] = useState(() => localStorage.getItem("nick") ?? "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clean = cleanNick(nick);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (!clean || busy) return;
    localStorage.setItem("nick", clean);
    setBusy(true);
    setError("");
    try {
      await onEnter(clean, password);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <CrestLayout>
      <form onSubmit={submit} class="grid gap-5">
        <p class="text-lg text-pretty">
          {joining
            ? "Você recebeu o link de uma sala. Escolha um nickname para entrar."
            : "Crie uma sala, mande o link e compartilhe sua tela. Quem recebe o link entra sem senha."}
        </p>
        <div class="grid gap-2">
          <Label htmlFor="nick">Nickname</Label>
          <div class="flex items-center gap-2">
            <img src={avatar(clean)} alt="" class="pixelated size-10 shrink-0 rounded-sm" />
            <Input
              id="nick" value={nick} onInput={(e) => setNick(e.currentTarget.value)}
              maxLength={NICK_MAX} autoComplete="username" spellcheck={false} autoFocus required className="h-10"
            />
          </div>
        </div>
        {!joining && (
          <div class="grid gap-2">
            <Label htmlFor="password">Senha para criar salas</Label>
            <Input
              id="password" type="password" value={password} autoComplete="current-password" required className="h-10"
              onInput={(e) => setPassword(e.currentTarget.value)}
              aria-invalid={!!error} aria-describedby="entry-error"
            />
          </div>
        )}
        <Button size="lg" disabled={busy}>
          {joining ? "Entrar na sala" : busy ? "Criando…" : "Criar sala"}
        </Button>
        <p id="entry-error" role="alert" class="min-h-6 text-sm text-red-300">{error}</p>
      </form>
    </CrestLayout>
  );
}
