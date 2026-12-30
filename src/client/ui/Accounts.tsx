import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { RoomClient } from "../room";
import { Avatar, TagDots, UserCard } from "./People";

/** Todas as contas do grupo, para quem gerencia contas: cada uma abre o cartão com as ações. */
export function AccountsDialog({ room, open, onOpenChange }: { room: RoomClient; open: boolean; onOpenChange(v: boolean): void }) {
  const online = new Set(room.peers.value.map((p) => p.id));
  const accounts = room.accounts.value;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto"
        // No preact, o clique dentro do cartão (que vive num portal) não sobe pela árvore até a janela,
        // e ela achava que era um clique fora e fechava.
        onInteractOutside={(e) => {
          if ((e.target as Element | null)?.closest?.("[data-radix-popper-content-wrapper]")) e.preventDefault();
        }}>
        <DialogHeader>
          <DialogTitle>Contas</DialogTitle>
          <DialogDescription>
            {accounts.length} {accounts.length === 1 ? "conta" : "contas"}. Clique numa conta para gerar senha nova,
            mexer nos cargos ou remover.
          </DialogDescription>
        </DialogHeader>
        <ul class="grid gap-0.5" aria-label="Todas as contas">
          {accounts.map((a) => (
            <li key={a.id} class="flex">
              <UserCard room={room} account={a.id} side="bottom">
                <button type="button" class="flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-1.5 text-left hover:bg-accent">
                  <Avatar room={room} nick={a.nick} avatar={a.avatar} className="size-8" />
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-sm">{a.nick}{a.id === room.me.value && " (você)"}</span>
                    <span class="block truncate text-xs text-muted-foreground">
                      @{a.username} · {online.has(a.id) ? "na sala" : "fora da sala"}{a.silenced && " · silenciado"}
                    </span>
                  </span>
                  <TagDots room={room} account={a.id} />
                </button>
              </UserCard>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
