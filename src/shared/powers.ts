import type { Tag } from "./protocol";

/** Poderes que um cargo (tag com poderes) pode dar. Cada um é um bit. */
export const POWERS = {
  ROLES: 1,
  KICK: 2,
  MOVE: 4,
  SILENCE: 8,
  EDIT: 16,
  DELETE: 32,
  BANNER: 64,
  ACCOUNTS: 128,
  CASINO: 256,
} as const;
export const ALL_POWERS = 511;

/** Nome e explicação de cada poder, na ordem em que aparecem na tela. */
export const POWER_LABELS: [bit: number, label: string, description: string][] = [
  [POWERS.ROLES, "Gerenciar cargos", "Criar, editar e apagar cargos, e dar ou tirar cargos"],
  [POWERS.KICK, "Tirar da sala", "Derrubar alguém da sala e encerrar o login dela"],
  [POWERS.MOVE, "Mover pessoas", "Mudar alguém de canal de voz, pelo cartão ou arrastando, e mandar para a Prisão"],
  [POWERS.SILENCE, "Silenciar", "Silenciar o microfone de alguém para todos"],
  [POWERS.EDIT, "Editar mensagens", "Editar mensagens de outras pessoas"],
  [POWERS.DELETE, "Apagar mensagens", "Apagar mensagens de outras pessoas"],
  [POWERS.BANNER, "Avisos", "Mandar aviso sem esperar, furar a fila e derrubar o aviso no ar"],
  [POWERS.ACCOUNTS, "Gerenciar contas", "Trocar o apelido, gerar senha nova e remover contas"],
  [POWERS.CASINO, "Gerenciar cassino", "Começar uma nova temporada e perdoar dívidas"],
];

export interface Actor {
  perms: number;
  admin: boolean;
}

/** Tags de uma conta, na ordem em que foram criadas. */
const tagsOf = (tags: Tag[], assigned: Record<string, number[]>, account: string) => {
  const mine = new Set(assigned[account] ?? []);
  return tags.filter((t) => mine.has(t.id));
};

export function powersOf(tags: Tag[], assigned: Record<string, number[]>, account: string) {
  return tagsOf(tags, assigned, account).reduce((p, t) => p | t.perms, 0);
}

export function isAdminOf(tags: Tag[], assigned: Record<string, number[]>, account: string) {
  return tagsOf(tags, assigned, account).some((t) => t.fixed);
}

export function actorOf(tags: Tag[], assigned: Record<string, number[]>, account: string): Actor {
  const admin = isAdminOf(tags, assigned, account);
  return { perms: admin ? ALL_POWERS : powersOf(tags, assigned, account), admin };
}

/** Se `actor` pode usar o poder (contra `target`, se houver). Ninguém sem Admin age contra um Admin. */
export function may(actor: Actor, power: number, target?: { admin: boolean }) {
  if (actor.admin) return true;
  if ((actor.perms & power) !== power) return false;
  return !target?.admin;
}

/** Cargo mais alto (o criado primeiro) da conta: agrupa a lista de membros e dá a cor do nome. */
export function topRole(tags: Tag[], assigned: Record<string, number[]>, account: string): Tag | null {
  return tagsOf(tags, assigned, account).sort((a, b) => a.id - b.id).find((t) => t.perms > 0) ?? null;
}

/** Cor do cargo mais alto da conta, para o nome na lista. */
export function roleColor(tags: Tag[], assigned: Record<string, number[]>, account: string) {
  return topRole(tags, assigned, account)?.color ?? null;
}
