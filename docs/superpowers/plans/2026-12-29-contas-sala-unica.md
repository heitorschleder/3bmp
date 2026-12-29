# Contas, sala única e cargos — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trocar as salas por link por uma sala única com contas (login e senha), cargos com poderes e moderação.

**Architecture:** O Worker encaminha `/api/register|login|logout|me|room|files|avatars` para um único Durable Object (`ROOMS.idFromName("grupo")`), que guarda contas e sessões no próprio SQLite e autentica pelo cookie. O WebSocket é aceito com o id da conta como tag (`ctx.acceptWebSocket(ws, [account])`). Tags ganham um campo `perms` (bits); poderes são verificados no servidor por funções puras em `src/shared/powers.ts`, que o cliente também usa para mostrar só o que a pessoa pode fazer.

**Tech Stack:** Cloudflare Workers + Durable Objects (SQLite), WebCrypto (PBKDF2), Preact + signals, shadcn/ui, vitest (com `node:sqlite` simulando o `SqlStorage`), Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-12-29-contas-sala-unica-design.md`

## Global Constraints

- Usuário: `^[a-z0-9_.-]{3,20}$` (minúsculo). Senha: 8 a 200 caracteres. Apelido: `cleanNick`, único sem diferenciar maiúsculas.
- PBKDF2-SHA256, 100 000 iterações, sal de 16 bytes, hash de 32 bytes.
- Sessão: token aleatório de 32 bytes, só o SHA-256 no banco, 90 dias, renovada em `/api/me` quando faltam menos de 45 dias. Cookie `sessao`, `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=7776000`.
- 5 senhas erradas seguidas bloqueiam o usuário por 15 minutos.
- Código de convite = `ROOM_PASSWORD` (`DEV_ROOM_PASSWORD` em dev). Admin = `ADMIN_USERNAME` (secret no deploy).
- Poderes (bits): ROLES=1, KICK=2, MOVE=4, SILENCE=8, EDIT=16, DELETE=32, BANNER=64, ACCOUNTS=128.
- Tag Admin: criada automaticamente, `fixed`, todos os poderes, não apaga nem muda poderes; último Admin não perde a tag nem a conta.
- Quem não é Admin não age contra Admin. Quem tem ROLES só marca poderes que tem e não mexe nos próprios cargos (Admin pode).
- Sem banir. Tirar da sala = encerrar sessões + fechar o WebSocket.
- Todo texto de interface em português, no tom atual do app.

## Review Focus

1. Pessoa logada em duas abas: a nova substitui a antiga, como hoje (código `CLOSE_REPLACED`). Teste no e2e.
2. Sessão apagada (tirar da sala, senha nova, conta removida) com a aba aberta: o socket fecha com código próprio e a tela volta para o login com a explicação, sem loop de reconexão. Teste no e2e (Beto é tirado).
3. Silenciado que recarrega a página continua silenciado; quem ouve corta o áudio dele mesmo que o cliente dele mande som. Teste unitário (`Accounts.setSilenced` persiste) e e2e (botão travado após reload).
4. Fotos e arquivos sem cookie dão 401. Teste no e2e com `fetch` de um contexto sem login.
5. Apelido trocado para um já usado por outra conta (variação de maiúsculas) é recusado. Teste unitário.

---

### Task 1: Poderes e tipos compartilhados

**Files:**
- Create: `src/shared/powers.ts`
- Modify: `src/shared/protocol.ts`
- Test: `test/powers.test.ts`

**Interfaces — Produces:**
- `POWERS = { ROLES:1, KICK:2, MOVE:4, SILENCE:8, EDIT:16, DELETE:32, BANNER:64, ACCOUNTS:128 } as const`, `ALL_POWERS = 255`, `POWER_LABELS: [bit, label, description][]`.
- `powersOf(tags: Tag[], assigned: Record<string, number[]>, account: string): number`
- `isAdminOf(tags, assigned, account): boolean` (tem a tag `fixed`).
- `may(actor: {perms:number; admin:boolean}, power: number, target?: {admin:boolean; self?: boolean}): boolean` — exige o bit (Admin sempre tem) e recusa alvo Admin se o ator não é Admin.
- `roleColor(tags, assigned, account): string | null` — cor da tag com poderes de menor id.
- `protocol.ts`: `Tag` ganha `perms: number; fixed: boolean`; `Account { id; username; nick; avatar; silenced }`; `Peer.silenced`; `ChatMessage.edited: number | null`; `Reaction.by` passa a ser ids de conta; `USERNAME = /^[a-z0-9_.-]{3,20}$/`, `PASSWORD_MIN = 8`, `PASSWORD_MAX = 200`; códigos `CLOSE_KICKED=4005`, `CLOSE_REMOVED=4006`, `CLOSE_SIGNED_OUT=4007`; remove `ROOM_ID`, `CLOSE_BAD_LINK`, `nickKey`.
- Requests novos: `edit {id,text}`, `kick {account}`, `move {account, channel: VoiceChannel|null}`, `silence {account, on}`, `resetPassword {account} → {password}`, `removeAccount {account}`, `tagUpdate {id,name,color,perms}`, `tagCreate` ganha `perms`, `tagSet {account, tag, on}`, `bannerDrop {}`, `profile {nick?: string; avatar?: string|null}`, `password {current, next}`. `hello` vira `{ t: "hello" }`.
- ServerMessages novas: `{t:"accounts"; accounts: Account[]}`, `{t:"edit"; id; text; edited}`, `{t:"moved"; channel: VoiceChannel|null}`; `welcome` ganha `me: Account`.

- [ ] **Step 1: testes** — `powersOf` soma bits de várias tags; `may` com `{perms: KICK, admin:false}` contra `{admin:true}` é false, contra `{admin:false}` é true; Admin (`admin:true, perms:0`) pode tudo; `roleColor` ignora tags sem poder e escolhe menor id.
- [ ] **Step 2:** rodar `npx vitest run test/powers.test.ts` → falha (módulo não existe).
- [ ] **Step 3:** implementar `powers.ts` e os tipos.
- [ ] **Step 4:** testes passam.
- [ ] **Step 5:** commit.

### Task 2: Contas e sessões no Durable Object

**Files:**
- Create: `src/worker/accounts.ts`, `test/sql.ts` (adapter `node:sqlite` → `SqlStorage`: `exec(query, ...args)` com `toArray()`, `one()`, iteração, `rowsWritten`; várias instruções sem argumentos vão para `db.exec`)
- Test: `test/accounts.test.ts`

**Interfaces — Produces (classe `Accounts(sql)`):**
- `register(username, password, nick): Promise<Account>` — valida regras, usuário e apelido únicos.
- `login(username, password, now?): Promise<Account>` — erro genérico "Usuário ou senha incorretos"; bloqueio após 5 erros por 15 min ("Muitas tentativas. Tente de novo em N minutos.").
- `openSession(account, now?): Promise<string>` (token), `session(token, now?): Promise<{account: Account; renew: boolean} | null>`, `closeSession(token)`, `closeAll(account)`.
- `get(id)`, `byUsername(username)`, `all(): Account[]`, `setNick(id, nick)`, `setAvatar(id, avatar|null)`, `setSilenced(id, on)`, `changePassword(id, current, next)`, `resetPassword(id): Promise<string>` (gera 12 caracteres legíveis, fecha sessões), `remove(id)`.
- Id da conta: 12 caracteres hex aleatórios (string, como os ids de `Peer` hoje).

- [ ] **Step 1: testes** — cadastro e login ok; senha errada recusada; 5 erros bloqueiam e o 6º com senha certa também falha; após 15 min (passando `now`) funciona; apelido `ANA` recusado se existe `Ana`; `session` devolve `renew` quando faltam < 45 dias e null após 90; `resetPassword` invalida sessões e a senha nova entra; `setSilenced` persiste em `get`; hash guardado ≠ senha.
- [ ] **Step 2:** falham.
- [ ] **Step 3:** implementar (tabelas `accounts`, `sessions`; PBKDF2 com WebCrypto).
- [ ] **Step 4:** passam.
- [ ] **Step 5:** commit.

### Task 3: Tags com poderes, Admin e avisos por conta

**Files:**
- Modify: `src/worker/people.ts`
- Test: `test/people.test.ts`

**Interfaces — Produces (classe `People`):**
- Tabela `tags` ganha `perms`, `fixed`; `tagged.who` e `banner_next.who` = id da conta. Na construção, cria a tag "Admin" (`#e11d48`, `perms=ALL_POWERS`, `fixed=1`) se não existir.
- `actor(account): { perms; admin }`.
- `createTag(actor, name, color, perms)`, `updateTag(actor, id, name, color, perms)`, `deleteTag(actor, id)`, `setTag(actor, actorId, target, tag, on)` — com as regras das Global Constraints.
- `makeAdmin(account)`, `forget(account)` (tira tags, fila e cooldown).
- `post(account, nick, avatar, text, skipCooldown, now?)` (furar a fila: entra logo atrás do aviso no ar), `drop()` (derruba o atual).

- [ ] **Step 1: testes** — sem ROLES não cria tag com poderes; com ROLES só marca subconjunto dos seus; não se atribui cargo (não-Admin); não-Admin não tira cargo de Admin; ninguém apaga/edita poderes do Admin; último Admin não perde a tag; tag comum qualquer um cria e atribui; aviso com BANNER ignora espera e fica na frente da fila.
- [ ] **Step 2:** falham. **Step 3:** implementar. **Step 4:** passam. **Step 5:** commit.

### Task 4: Chat por conta, editar e apagar de outros

**Files:**
- Modify: `src/worker/chat.ts`
- Test: `test/chat-store.test.ts`

**Interfaces — Produces:** coluna `edited`; `edit(id, text, canEdit: (author) => boolean): {text, edited} | null`; `remove(id, canDelete: (author) => boolean)`; `react(id, emoji, account)`; `author(id): string | null`.

- [ ] **Step 1: testes** — editar própria muda texto e marca `edited`; editar de outro sem permissão falha; texto vazio recusado; apagar com permissão de moderador; reação guarda id da conta.
- [ ] **Step 2–5:** falham, implementar, passam, commit.

### Task 5: Rotas, sala única e moderação no servidor

**Files:**
- Modify: `src/worker/index.ts`, `src/worker/room.ts`, `wrangler.jsonc`, `vite.config.ts`, `dev.vars.example`
- Delete: `src/worker/access.ts`, `test/access.test.ts`

Pontos decididos:
- Worker: `ROOM = env.ROOMS.get(env.ROOMS.idFromName("grupo"))`. Rotas `/api/register|login|logout` (POST, Origin, rate limit `AUTH_LIMIT` 10/min por IP — renomeia `CREATE_LIMIT`), `/api/me` (GET), `/api/room` (WebSocket, Origin), `/api/files[/id]`, `/api/avatars[/id]`. O Worker passa o convite certo ao DO no header interno `X-Invite` e o admin em `X-Admin` só no register/login (o DO também lê `env` direto — use `env`, não headers).
- DO: lê cookie `sessao`; sem sessão válida → 401 (HTTP) ou fecha com `CLOSE_SIGNED_OUT`. `acceptWebSocket(server, [account.id])`. Conta `ADMIN_USERNAME` ganha Admin em register/login.
- Moderação: `kick` (closeAll + fecha sockets da conta com `CLOSE_KICKED`), `move` (muda `voice.channel` no anexo, manda `moved` para a pessoa), `silence` (persiste; `Peer.silenced`; força `voice.muted`), `resetPassword` (fecha com `CLOSE_SIGNED_OUT`), `removeAccount` (`CLOSE_REMOVED`, `people.forget`), `edit`, `unsay` de outros, `bannerDrop`. Mudanças de conta disparam `accounts` para todos.
- Limite de pessoas (`MAX_PEERS`) continua.

- [ ] **Step 1:** `npm run typecheck` passa.
- [ ] **Step 2:** testes unitários passam.
- [ ] **Step 3:** commit.

### Task 6: Cliente — entrar, cadastro e conexão

**Files:**
- Modify: `src/client/ui/App.tsx`, `src/client/room.ts`, `src/client/socket.ts`, `src/client/chat.ts`

Pontos decididos: `App` chama `GET /api/me`; sem sessão mostra o brasão com abas "Entrar" e "Criar conta" (usuário, apelido, senha, código de convite). `/s/...` vira `/` com `history.replaceState`. `RoomClient(me: Account)` usa `/api/room`, `accounts` signal, `perms` computed. "Sair" no rodapé = logout. Códigos de fechamento novos levam ao login com a mensagem: KICKED "Você foi tirado da sala. Entre de novo para voltar.", REMOVED "Sua conta foi removida.", SIGNED_OUT "Sua sessão terminou. Entre de novo.". Remove a foto do `localStorage`.

- [ ] **Step 1:** typecheck. **Step 2:** commit.

### Task 7: Cliente — cartão, cargos, moderação, contas, chat e voz

**Files:**
- Modify: `src/client/ui/People.tsx`, `VoicePanel.tsx`, `ChatPanel.tsx`, `Room.tsx`, `src/client/voice.ts`
- Create: `src/client/ui/Accounts.tsx`

Pontos decididos:
- Cartão próprio: trocar apelido, foto e senha. Cartão de outros: ações conforme `may` — "Tirar da sala", "Mover para…" (canais + "Fora do canal de voz"), "Silenciar para todos"/"Tirar silêncio", "Gerar senha nova" (mostra a senha uma vez), "Remover conta" (confirma).
- TagPicker: ao criar/editar, checkboxes dos poderes que o ator tem; cargos com ícone de escudo; Admin não editável.
- Barra lateral: nome na cor do cargo; seção "Fora da sala" (`<details>` fechado) com contas offline.
- Botão "Contas" no rodapé só com ACCOUNTS → diálogo com todas as contas, cada uma abre o cartão.
- Chat: "Editar" em mensagens próprias ou com EDIT; "(editada)"; apagar de outros com DELETE; nome e foto atuais do autor.
- Voz: `moved` troca o canal do signal sem republicar; silenciado → microfone desligado e botão travado; ouvintes zeram o volume de `Peer.silenced`.

- [ ] **Step 1:** typecheck. **Step 2:** commit.

### Task 8: e2e, README e deploy

**Files:** `e2e/run.ts`, `README.md`

- [ ] e2e cadastra Ana (admin via `ADMIN_USERNAME=ana` no dev), Beto, Caio, Duda com o convite; mantém a cobertura atual; adiciona: convite errado recusado, login errado, Admin cria cargo "Moderador" com SILENCE e dá a Beto, Beto silencia Caio, Caio recarrega e segue travado, Beto não consegue tirar Ana, Ana move Caio de canal, Ana edita mensagem de Duda, Ana tira Beto (volta ao login com a mensagem), arquivo sem cookie → 401, aba dupla substitui.
- [ ] `rtk proxy npm run test:e2e` termina com "Tudo certo."; `rtk proxy npx vitest run` passa.
- [ ] README atualizado; `wrangler secret put ADMIN_USERNAME`; `npm run deploy`; commit e push.
