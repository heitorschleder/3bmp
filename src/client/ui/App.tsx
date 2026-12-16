import { useEffect, useState } from "preact/hooks";
import { cleanNick, NICK_MAX, ROOM_ID } from "../../shared/protocol";
import { avatar, WORDMARK } from "../bitmap";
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
  useEffect(() => room ? () => room.leave() : undefined, [room]);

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

export function Wordmark() {
  return (
    <svg class="wordmark" viewBox="0 0 23 7" shape-rendering="crispEdges" role="img" aria-label="3BMP">
      <path d={WORDMARK} fill="currentColor" />
    </svg>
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
    <main class="entry">
      <h1><Wordmark /></h1>
      <form onSubmit={submit}>
        <p>
          {joining
            ? "Você recebeu o link de uma sala. Escolha um nickname para entrar."
            : "Crie uma sala, mande o link e compartilhe sua tela. Quem recebe o link entra sem senha."}
        </p>
        <label for="nick">Nickname</label>
        <div class="entry-row">
          <img class="avatar" src={avatar(clean)} alt="" />
          <input
            id="nick" value={nick} onInput={(e) => setNick(e.currentTarget.value)}
            maxLength={NICK_MAX} autocomplete="username" spellcheck={false} autofocus required
          />
          {joining && <button class="primary" disabled={busy}>Entrar na sala</button>}
        </div>
        {!joining && (
          <>
            <label for="password">Senha para criar salas</label>
            <div class="entry-row">
              <input
                id="password" type="password" value={password} autocomplete="current-password" required
                onInput={(e) => setPassword(e.currentTarget.value)}
                aria-invalid={!!error} aria-describedby="entry-error"
              />
              <button class="primary" disabled={busy}>{busy ? "Criando…" : "Criar sala"}</button>
            </div>
          </>
        )}
        <div id="entry-error" class="error" role="alert">{error}</div>
      </form>
    </main>
  );
}
