/** Marcações no chat: `@login` de uma conta. O texto guarda o login; a tela mostra o apelido atual. */

export interface Mention {
  /** Posição do `@` no texto. */
  start: number;
  /** Logo depois do login. */
  end: number;
  /** Id da conta marcada. */
  account: string;
}

const TOKEN = /@([a-z0-9_.-]+)/gi;
const LINK = /https?:\/\/\S+/g;

/**
 * As marcações de contas que existem. Aceita `@Ana` (qualquer caixa), ignora o que está
 * dentro de links e e-mails, e tira a pontuação do fim ("fala, @ana." marca ana).
 */
export function findMentions(text: string, accounts: readonly { id: string; username: string }[]): Mention[] {
  if (!text.includes("@")) return [];
  const byName = new Map(accounts.map((a) => [a.username, a.id]));
  // Links viram espaços do mesmo tamanho, para as posições continuarem valendo.
  const plain = text.replace(LINK, (s) => " ".repeat(s.length));
  const found: Mention[] = [];
  for (const m of plain.matchAll(TOKEN)) {
    const before = plain[m.index - 1];
    if (before && /[\w@.]/.test(before)) continue;
    let name = m[1]!.toLowerCase();
    while (name && !byName.has(name) && /[.-]$/.test(name)) name = name.slice(0, -1);
    const id = byName.get(name);
    if (id) found.push({ start: m.index, end: m.index + 1 + name.length, account: id });
  }
  return found;
}

/** O `@algo` que está sendo digitado logo antes do cursor, para o autocompletar. */
export function typingMention(text: string, caret: number): { start: number; query: string } | null {
  const m = /(^|\s)@([a-z0-9_.-]{0,20})$/i.exec(text.slice(0, caret));
  return m ? { start: m.index + m[1]!.length, query: m[2]!.toLowerCase() } : null;
}
