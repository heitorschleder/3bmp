import { DownloadIcon } from "lucide-react";
import { useEffect, useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NICK_MAX, PASSWORD_MIN, cleanNick, type Account } from "../../shared/protocol";
import { avatar } from "../bitmap";
import { DOWNLOAD_URL, offerDownload } from "../desktop";
import { RoomClient } from "../room";
import { RoomView } from "./Room";

async function post(path: string, body?: unknown) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  }).catch(() => null);
  if (!res) throw new Error("Sem conexão com o servidor. Verifique a internet e tente de novo.");
  const data = (await res.json().catch(() => ({}))) as { account?: Account; error?: string };
  if (!res.ok) throw new Error(data.error ?? "Não deu certo. Tente de novo.");
  return data;
}

export function App() {
  /** undefined: ainda conferindo a sessão; null: precisa entrar. */
  const [me, setMe] = useState<Account | null | undefined>(undefined);
  const [room, setRoom] = useState<RoomClient | null>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    // Links de salas antigas (/s/...) levam para a sala única.
    if (location.pathname !== "/") history.replaceState(null, "", "/");
    fetch("/api/me")
      .then(async (res) => (res.ok ? ((await res.json()) as { account: Account }).account : null))
      .catch(() => null)
      .then((account) => {
        setMe(account);
        if (account) setRoom(new RoomClient(account));
      });
  }, []);
  useEffect(() => (room ? () => room.leave() : undefined), [room]);

  // A sessão acabou com a sala aberta (tirado da sala, senha nova, conta removida): volta para o login.
  const signedOut = room?.signedOut.value;
  useEffect(() => {
    if (!signedOut || !room) return;
    setMessage(room.closedReason.value);
    setRoom(null);
    setMe(null);
  }, [signedOut]);

  const enter = (account: Account) => {
    setMessage("");
    setMe(account);
    setRoom(new RoomClient(account));
  };
  const logout = async () => {
    setRoom(null);
    setMe(null);
    await post("/api/logout").catch(() => {});
  };

  if (me === undefined) return <CrestLayout><p class="text-muted-foreground">Carregando…</p></CrestLayout>;
  if (!me || !room) return <Entry message={message} onEnter={enter} />;
  return <RoomView room={room} onLeave={logout} onRejoin={() => setRoom(new RoomClient(me))} />;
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

/** Entrar com usuário e senha, ou criar a conta com o código de convite. */
function Entry({ message, onEnter }: { message: string; onEnter(account: Account): void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [nick, setNick] = useState("");
  const [invite, setInvite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const registering = mode === "register";
  const clean = cleanNick(nick);

  const submit = async (e: Event) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { account } = registering
        ? await post("/api/register", { username, password, nick: clean, invite })
        : await post("/api/login", { username, password });
      onEnter(account!);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <CrestLayout>
      {message && <p role="alert" class="rounded-md border border-destructive/60 px-3 py-2 text-sm">{message}</p>}
      <div class="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="Entrar ou criar conta">
        {(["login", "register"] as const).map((m) => (
          <button key={m} type="button" role="tab" aria-selected={mode === m}
            onClick={() => {
              setMode(m);
              setError("");
            }}
            class="rounded-md py-1.5 text-sm text-muted-foreground aria-selected:bg-background aria-selected:text-foreground aria-selected:shadow-sm">
            {m === "login" ? "Entrar" : "Criar conta"}
          </button>
        ))}
      </div>
      <form onSubmit={submit} class="grid gap-4">
        <p class="text-pretty text-muted-foreground">
          {registering
            ? "Para criar a conta você precisa do código de convite do grupo."
            : "Entre com o seu usuário e senha."}
        </p>
        <div class="grid gap-2">
          <Label htmlFor="username">Usuário</Label>
          <Input id="username" value={username} onInput={(e) => setUsername(e.currentTarget.value.toLowerCase())}
            maxLength={20} autoComplete="username" autoCapitalize="none" spellcheck={false} autoFocus required className="h-10"
            aria-describedby={registering ? "username-hint" : undefined} />
          {registering && (
            <p id="username-hint" class="text-xs text-muted-foreground">
              É o seu login e não muda. Letras minúsculas, números, ponto, traço ou sublinhado.
            </p>
          )}
        </div>
        {registering && (
          <div class="grid gap-2">
            <Label htmlFor="nick">Apelido</Label>
            <div class="flex items-center gap-2">
              <img src={avatar(clean || username)} alt="" class="pixelated size-10 shrink-0 rounded-sm" />
              <Input id="nick" value={nick} onInput={(e) => setNick(e.currentTarget.value)}
                maxLength={NICK_MAX} spellcheck={false} required className="h-10" />
            </div>
          </div>
        )}
        <div class="grid gap-2">
          <Label htmlFor="password">Senha</Label>
          <Input id="password" type="password" value={password} onInput={(e) => setPassword(e.currentTarget.value)}
            autoComplete={registering ? "new-password" : "current-password"} minLength={registering ? PASSWORD_MIN : undefined}
            required className="h-10" placeholder={registering ? `${PASSWORD_MIN} ou mais caracteres` : undefined} />
        </div>
        {registering && (
          <div class="grid gap-2">
            <Label htmlFor="invite">Código de convite</Label>
            <Input id="invite" type="password" value={invite} onInput={(e) => setInvite(e.currentTarget.value)}
              autoComplete="off" required className="h-10" />
          </div>
        )}
        <Button size="lg" disabled={busy}>
          {registering ? (busy ? "Criando…" : "Criar conta e entrar") : busy ? "Entrando…" : "Entrar"}
        </Button>
        <p role="alert" class="min-h-6 text-sm text-red-300">{error}</p>
        {!registering && (
          <p class="text-sm text-muted-foreground">Esqueceu a senha? Peça para um admin gerar uma nova.</p>
        )}
      </form>
      {offerDownload && (
        <a href={DOWNLOAD_URL} class="flex items-center gap-2 text-sm text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
          <DownloadIcon className="size-4" aria-hidden />Baixar o app para Windows
        </a>
      )}
    </CrestLayout>
  );
}
