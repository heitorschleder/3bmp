import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Avatar, TagDots, UserCard } from "./People";
import { ScreenButton, nameStyle } from "./VoicePanel";
import { topRole } from "../../shared/powers";
import type { Account, Peer, Tag } from "../../shared/protocol";
import type { RoomClient } from "../room";

interface Row { account: Account; peer: Peer | null }

const byNick = (a: Row, b: Row) => a.account.nick.localeCompare(b.account.nick, "pt-BR", { sensitivity: "base" });

/**
 * Todas as contas do grupo, como a lista de membros do Discord: quem está
 * conectado aparece no grupo do cargo mais alto (ou em Online), e o resto em Offline.
 */
export function MemberList({ room }: { room: RoomClient }) {
  const peers = room.peers.value;
  const { tags, assigned } = room.tags.value;
  const rows: Row[] = room.accounts.value.map((account) => ({ account, peer: peers.find((p) => p.id === account.id) ?? null }));
  const online = rows.filter((r) => r.peer);
  const roles = new Map<number, { tag: Tag; rows: Row[] }>();
  const plain: Row[] = [];
  for (const row of online) {
    const role = topRole(tags, assigned, row.account.id);
    if (!role) plain.push(row);
    else (roles.get(role.id) ?? roles.set(role.id, { tag: role, rows: [] }).get(role.id)!).rows.push(row);
  }
  const groups = [
    ...[...roles.values()].sort((a, b) => a.tag.id - b.tag.id).map((g) => ({ name: g.tag.name, rows: g.rows })),
    { name: "Online", rows: plain },
    { name: "Offline", rows: rows.filter((r) => !r.peer) },
  ].filter((g) => g.rows.length);

  return (
    // Uma lista só, com os títulos dos grupos no meio: quem muda de grupo (ganhou um cargo, entrou, saiu)
    // continua sendo a mesma linha, e o cartão aberto dela não fecha.
    <ul class="grid content-start gap-0.5 p-2">
      {groups.flatMap((g, i) => [
        <li key={`grupo:${g.name}`} role="none" class={`px-2 pb-1 ${i ? "pt-3" : ""}`}>
          <h3 class="truncate text-xs font-medium text-muted-foreground">
            {g.name} — <span class="tabular-nums">{g.rows.length}</span>
          </h3>
        </li>,
        ...g.rows.sort(byNick).map((r) => <Member key={r.account.id} room={room} {...r} />),
      ])}
    </ul>
  );
}

function Member({ room, account, peer }: Row & { room: RoomClient }) {
  const self = account.id === room.me.value;
  const where = !peer ? null : peer.share ? "Compartilhando a tela" : peer.voice ? `Em ${peer.voice.channel}` : "Na sala";
  return (
    <li class="flex items-center gap-0.5" data-status={peer ? "online" : "offline"}>
      <UserCard room={room} account={account.id} side="left">
        <button type="button" title={self ? "Seu perfil" : `Perfil de ${account.nick}`}
          class={`flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 py-1 text-left hover:bg-accent ${peer ? "" : "opacity-50 hover:opacity-100"}`}>
          <span class="relative shrink-0">
            <Avatar room={room} nick={account.nick} avatar={account.avatar} className={`size-8 ${peer ? "" : "grayscale"}`} />
            <span aria-hidden class={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-card ${peer ? "bg-emerald-500" : "bg-zinc-500"}`} />
          </span>
          <span class="grid min-w-0 flex-1">
            <span class="flex min-w-0 items-center gap-1.5 text-sm">
              <span class="truncate" style={nameStyle(room, account.id)}>{account.nick}{self && " (você)"}</span>
              <TagDots room={room} account={account.id} />
            </span>
            {where && <span class="truncate text-xs text-muted-foreground">{where}</span>}
          </span>
          <span class="sr-only">{peer ? ", online" : ", offline"}</span>
        </button>
      </UserCard>
      {peer?.share && <ScreenButton room={room} peer={peer} self={self} />}
    </li>
  );
}

/** Em telas estreitas a lista não cabe ao lado: abre por um botão do rodapé. */
export function MembersDialog({ room, open, onOpenChange }: { room: RoomClient; open: boolean; onOpenChange(open: boolean): void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Membros</DialogTitle>
          <DialogDescription>Quem está conectado e quem não está.</DialogDescription>
        </DialogHeader>
        <MemberList room={room} />
      </DialogContent>
    </Dialog>
  );
}
