import { MegaphoneIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "preact/hooks";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BANNER_COOLDOWN_MS, BANNER_SHOW_MS, BANNER_TEXT_MAX } from "../../shared/protocol";
import { POWERS, may } from "../../shared/powers";
import type { RoomClient } from "../room";
import { Avatar } from "./People";

/** Aviso no topo da sala: um por vez, por 30 segundos, na ordem em que foram mandados. */
export function Banner({ room }: { room: RoomClient }) {
  const { current, queued } = room.banner.value;
  const [hidden, setHidden] = useState(0);
  if (!current || hidden === current.id) return null;
  const left = Math.max(0, current.until - Date.now());
  return (
    <div role="status" aria-label="Aviso" class="relative flex items-center gap-3 overflow-hidden border-b bg-secondary px-3 py-2">
      <MegaphoneIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <Avatar room={room} nick={current.nick} avatar={current.avatar} className="size-6" />
      <p class="min-w-0 flex-1 text-sm break-words">
        <b class="font-medium">{current.nick}:</b> {current.text}
      </p>
      {queued > 0 && <span class="shrink-0 text-xs text-muted-foreground tabular-nums">+{queued} na fila</span>}
      {may(room.actor.value, POWERS.BANNER) && (
        <Button variant="ghost" size="sm" className="h-7" title="Tirar este aviso do ar para todos"
          onClick={() => void room.request("bannerDrop", {}).catch((e: Error) => toast.error(e.message))}>
          Derrubar
        </Button>
      )}
      <Button variant="ghost" size="icon" className="size-7" aria-label="Esconder este aviso" title="Esconder este aviso"
        onClick={() => setHidden(current.id)}>
        <XIcon />
      </Button>
      {/* Barra que esvazia até o próximo aviso. */}
      <span key={current.id} aria-hidden class="absolute bottom-0 left-0 h-0.5 w-full origin-left bg-primary/60 motion-reduce:hidden"
        style={{ animation: `banner-time ${left}ms linear forwards`, transform: `scaleX(${left / BANNER_SHOW_MS})` }} />
    </div>
  );
}

/** Janela para mandar um aviso ao banner. Cada pessoa manda um a cada 10 minutos. */
export function BannerDialog({ room, open, onOpenChange }: { room: RoomClient; open: boolean; onOpenChange(v: boolean): void }) {
  const key = "bannerNext";
  const skip = may(room.actor.value, POWERS.BANNER);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const next = Number(localStorage.getItem(key) ?? 0);
  const wait = skip ? 0 : Math.max(0, next - now);
  const { current, queued } = room.banner.value;
  const ahead = (current ? 1 : 0) + queued;

  useEffect(() => {
    if (!open) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [open]);

  const send = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { next } = await room.request("bannerPost", { text });
      localStorage.setItem(key, String(next));
      setText("");
      onOpenChange(false);
      toast.success(ahead && !skip ? `Aviso na fila: ${ahead} antes do seu` : ahead ? "Aviso na frente da fila" : "Aviso no ar");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Não foi possível mandar o aviso");
    } finally {
      setBusy(false);
    }
  };

  const minutes = Math.ceil(wait / 60_000);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form class="grid gap-4" onSubmit={send}>
          <DialogHeader>
            <DialogTitle>Mandar um aviso</DialogTitle>
            <DialogDescription>
              O aviso aparece no topo da sala para todos por 30 segundos.
              {skip ? " Com o seu cargo, ele não espera e passa na frente da fila."
                : ` Cada pessoa pode mandar um a cada ${BANNER_COOLDOWN_MS / 60_000} minutos.`}
              {!skip && ahead > 0 && ` Agora há ${ahead} ${ahead === 1 ? "aviso" : "avisos"} na frente.`}
            </DialogDescription>
          </DialogHeader>
          <div class="grid gap-1">
            <textarea value={text} maxLength={BANNER_TEXT_MAX} rows={3} aria-label="Texto do aviso" autoFocus
              placeholder="Ex.: Partida começando em 5 minutos, entrem no canal Partida"
              onInput={(e) => setText(e.currentTarget.value)}
              class="resize-none rounded-md border bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus:ring-2 focus:ring-ring/50" />
            <span class="justify-self-end text-xs text-muted-foreground tabular-nums">{text.length}/{BANNER_TEXT_MAX}</span>
          </div>
          <DialogFooter>
            {wait > 0 && (
              <p class="mr-auto self-center text-sm text-muted-foreground">
                Você pode mandar outro em {minutes} {minutes === 1 ? "minuto" : "minutos"}.
              </p>
            )}
            <Button type="submit" disabled={busy || !text.trim() || wait > 0}><MegaphoneIcon />Mandar aviso</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
