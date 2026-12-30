# Cassino 3BMP (blackjack): plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendada) ou superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam caixas de seleção (`- [ ]`) para acompanhar o andamento.

**Objetivo:** uma mesa de blackjack dentro da sala do 3BMP. O dealer é o software. A mesa tem fichas por conta, empréstimos, ranking (mais rico e PASPALHO), temporadas e animações fluidas em CSS 3D + GSAP.

**Arquitetura:**
- **Servidor:** as regras puras ficam em `src/shared/blackjack.ts`. A mesa é uma máquina de estados pura (`src/worker/casino/table.ts`) que recebe a carteira por interface. O Durable Object da sala (`Room`) grava o estado da mesa no SQLite a cada transição, agenda os prazos no `alarm()` que já existe e transmite o estado público. A carta virada do dealer nunca sai do servidor antes da revelação.
- **Cliente:** a tela da mesa é carregada por `import()` só quando alguém abre a mesa.

**Tecnologias:** Cloudflare Workers + Durable Object (SQLite), Preact + signals, Tailwind v4, shadcn/ui, GSAP (novo), vitest e Playwright (`e2e/run.ts`).

**Spec:** `docs/superpowers/specs/2026-12-30-cassino-blackjack-design.md`. Os valores de regras, limites, pagamentos e textos dos anúncios estão lá e valem como estão.

## Restrições globais

- Node: `export PATH=~/.nvm/versions/node/v22.23.2/bin:$PATH`. Os comandos levam o prefixo `rtk proxy`.
- **Verificação:**
  - `npm run typecheck`;
  - `npx vitest run`;
  - `timeout 590 rtk proxy npm run test:e2e`, que precisa terminar em "Tudo certo.";
  - `npm run test:desktop` antes do deploy final.
- **Commits:** `git -c user.email=100155822+heitorschleder@users.noreply.github.com commit`, com a linha `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` no fim.
- **Nunca ler** `.dev.vars` nem `.env*`.
- **Textos:** tudo o que aparece na tela e nas mensagens de erro fica em português. Comentários no código também em português, no estilo do resto do projeto.
- **Constantes da spec:**
  - 6 baralhos, corte em 75%, dealer S17;
  - blackjack 3:2, seguro 2:1;
  - aposta principal de 10 a 500, laterais de 0 a 100;
  - fichas de 5, 25, 100 e 500;
  - 7 cadeiras;
  - apostas 15 s, decisão 20 s, 2 ausências seguidas e a pessoa é levantada;
  - começo com 1.000, empréstimo e pagamento de 1.000;
  - até 4 mãos ao dividir;
  - 21+3: 100/40/30/10/5;
  - Perfect Pairs: 25/12/6.
- **Animação:** só `transform` e `opacity`. Respeitar `prefers-reduced-motion`. Pausar com a aba escondida. Sem WebGL.
- **Carga:** o GSAP e a tela da mesa não entram no pacote principal. Conferir com `vite build`: o chunk principal não pode conter `gsap`.

## Pontos de atenção na revisão

1. **Servidor hibernado no meio da rodada.** A memória do DO some, e o estado precisa voltar do SQLite com as mesmas apostas e o mesmo sapato. Teste na Tarefa 5: `Table.fromJSON(table.toJSON())` continua a rodada igual.
2. **Jogador sai da sala ou cai no meio da vez.** A rodada não pode travar: o prazo de 20 s age sozinho, mesmo com a pessoa desconectada. Teste na Tarefa 5: um jogador que nunca age e a rodada termina pelo `tick`.
3. **Duas abas ou cliques duplos apostando ao mesmo tempo.** As fichas nunca podem ficar negativas e nunca se debita duas vezes. Teste na Tarefa 3: `debit` acima do saldo é recusado, e duas chamadas seguidas debitam certo.
4. **Nova temporada pedida no meio da rodada.** Só zera depois do pagamento. O hall da fama guarda os títulos de antes do zero. Teste na Tarefa 6.
5. **Conta removida com cadeira ou aposta.** A cadeira é liberada, a mão é encerrada como "stand" e a carteira sai do ranking. Teste na Tarefa 6: `removeAccount` com a pessoa sentada.

---

### Tarefa 1: regras puras do blackjack

**Arquivos:**
- Criar: `src/shared/blackjack.ts`
- Teste: `test/worker/blackjack.test.ts`

**Interfaces produzidas:**
```ts
export type Suit = "♠" | "♥" | "♦" | "♣";
export type Rank = "A" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "J" | "Q" | "K";
export interface Card { r: Rank; s: Suit }
export const CASINO = { decks: 6, cut: 0.75, seats: 7, start: 1000, loan: 1000, minBet: 10, maxBet: 500, maxSide: 100,
  chips: [5, 25, 100, 500], betMs: 15_000, turnMs: 20_000, maxIdle: 2, maxHands: 4 } as const;
export function handValue(cards: Card[]): { total: number; soft: boolean };
export function isBlackjack(cards: Card[], fromSplit: boolean): boolean;
export function canSplit(cards: Card[], hands: number): boolean;   // mesmo valor (10/J/Q/K iguais), hands < 4
export function dealerHits(cards: Card[]): boolean;                 // S17: compra com total < 17
export type ThreeKind = "suitedTrips" | "straightFlush" | "trips" | "straight" | "flush";
export function twentyOnePlus3(a: Card, b: Card, up: Card): { kind: ThreeKind; pays: number } | null;
export type PairKind = "perfect" | "colored" | "mixed";
export function perfectPairs(a: Card, b: Card): { kind: PairKind; pays: number } | null;
export const PAIR_LABEL: Record<PairKind, string>; export const THREE_LABEL: Record<ThreeKind, string>; // textos em português
```

- [ ] **Passo 1: testes que falham.**
  - `handValue`:
    - `[A,K]` dá `{21, soft:true}`;
    - `[A,A,9]` dá `{21, soft:true}`;
    - `[A,9,5]` dá `{15, soft:false}`;
    - `[K,Q,5]` dá `{25, soft:false}`.
  - `isBlackjack`:
    - `([A,K], false)` dá true;
    - `([A,K], true)` dá false.
  - `canSplit`:
    - `([K,Q], 1)` dá true;
    - `([8,8], 4)` dá false;
    - `([8,9], 1)` dá false.
  - `dealerHits`:
    - `[10,6]` dá true;
    - `[A,6]` (17 mole) dá false.
  - `twentyOnePlus3`:
    - 7♥7♥7♥ dá `suitedTrips` / 100;
    - 5♠6♠7♠ dá `straightFlush` / 40;
    - 7♥7♠7♦ dá `trips` / 30;
    - Q♥K♠A♦ dá `straight` / 10;
    - A♥2♠3♦ dá `straight` / 10;
    - K♠A♠2♠ dá `flush` / 5 (sem volta na sequência);
    - 2♥9♥K♥ dá `flush` / 5;
    - 2♥9♠K♦ dá null.
  - `perfectPairs`:
    - 8♥8♥ dá `perfect` / 25;
    - 8♥8♦ dá `colored` / 12;
    - 8♥8♠ dá `mixed` / 6;
    - 8♥9♥ dá null.
- [ ] **Passo 2:** `npx vitest run test/worker/blackjack.test.ts` falha porque o módulo não existe.
- [ ] **Passo 3:** implementar em `src/shared/blackjack.ts`. Cada função é pura e sem dependências.
- [ ] **Passo 4:** os testes passam e `npm run typecheck` passa.
- [ ] **Passo 5:** commit com a mensagem "Cassino: regras puras do blackjack".

### Tarefa 2: sapato

**Arquivos:**
- Criar: `src/worker/casino/shoe.ts`
- Teste: `test/worker/casino-shoe.test.ts`

**Interfaces:**
- **Usa:** `Card` e `CASINO` (Tarefa 1).
- **Produz:**
  ```ts
  export interface Shoe { cards: Card[]; next: number; cutAt: number }
  export function newShoe(rand?: (n: number) => number): Shoe;      // 312 cartas, Fisher–Yates; rand padrão usa crypto.getRandomValues sem viés
  export function riggedShoe(spec: string): Shoe;                    // "A♠,K♥,..." na ordem de saída; só para testes (env CASINO_SHOE)
  export function draw(shoe: Shoe): Card;                            // se acabar (só no viciado), recomeça um sapato normal
  export const pastCut = (shoe: Shoe) => shoe.next >= shoe.cutAt;
  ```

- [ ] **Passo 1: testes que falham.**
  - `newShoe()` tem 312 cartas, e cada carta aparece 6 vezes.
  - `cutAt === 234`.
  - Com um `rand` fixo, a ordem sai determinística.
  - `riggedShoe("A♠,K♥")` faz `draw` devolver A♠ e depois K♥.
  - `pastCut` vira true em 234.
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar. O `rand(n)` padrão sorteia um inteiro em `[0,n)` por rejeição sobre `crypto.getRandomValues(Uint32Array)`, para não ter viés.
- [ ] **Passo 4:** os testes passam.
- [ ] **Passo 5:** commit com a mensagem "Cassino: sapato".

### Tarefa 3: carteiras, ranking e temporadas

**Arquivos:**
- Criar: `src/worker/casino/wallets.ts`
- Teste: `test/worker/casino-wallets.test.ts`, usando `memorySql()` de `test/worker/sql.ts`.

**Interfaces:**
- **Usa:** `CASINO` (Tarefa 1).
- **Produz** (os tipos vão em `src/shared/protocol.ts`):
  ```ts
  export interface Wallet { account: string; chips: number; debt: number; loans: number; best: number } // best: maior prêmio líquido numa mão
  export interface Ranking { season: number; rows: (Wallet & { balance: number })[]; richest: string | null; paspalho: string | null }
  export interface HallEntry { season: number; ended: number; champion: { account: string; nick: string; balance: number } | null;
    paspalho: { account: string; nick: string; balance: number } | null }
  export class Wallets {
    constructor(sql: SqlStorage);
    season(): number;
    get(account: string): Wallet;                       // cria com 1.000 na temporada atual se não existir
    debit(account: string, amount: number): void;       // UPDATE ... WHERE chips >= ? ; 0 linhas => throw "Fichas insuficientes. Peça um empréstimo."
    credit(account: string, amount: number, win?: number): void; // win atualiza best = max(best, win)
    loan(account: string): Wallet;                      // +1000 fichas, +1000 dívida, loans+1
    repay(account: string): Wallet;                     // −1000 fichas e −1000 dívida; sem dívida => "Você não deve nada"; sem fichas => "Fichas insuficientes"
    forgive(account: string): number;                   // zera a dívida, devolve quanto era
    ranking(accounts: string[]): Ranking;               // contas sem carteira entram com 1.000; ordem por saldo desc
    titles(accounts: string[]): { richest: string | null; paspalho: string | null; changed: ("richest" | "paspalho")[] };
    newSeason(nicks: Map<string, string>, accounts: string[]): HallEntry; // grava o hall, abre a temporada nova
    hall(): HallEntry[];
    remove(account: string): void;
  }
  ```
- **Tabelas:**
  - `casino_wallets(season, account, chips, debt, loans, best, PRIMARY KEY(season, account))`;
  - `casino_titles(kind PRIMARY KEY, account)`, com o dono atual de cada título;
  - `casino_hall(season PRIMARY KEY, ended, champion, champion_nick, champion_balance, paspalho, paspalho_nick, paspalho_balance)`;
  - `casino_meta(key PRIMARY KEY, value)` com `season`.

- [ ] **Passo 1: testes que falham.**
  - Começo e débito:
    - `get` novo dá 1.000/0/0;
    - `debit(…, 1001)` é recusado com "Fichas insuficientes";
    - `debit` 600 duas vezes: a segunda é recusada e as fichas ficam em 400.
  - Empréstimo e pagamento:
    - `loan` dá 2.000 fichas e 1.000 de dívida, com `loans` = 1, e o saldo continua 1.000;
    - `repay` sem dívida é recusado;
    - `forgive` devolve 1.000 e zera a dívida.
  - Títulos:
    - todos com 1.000 dão `richest:null` e `paspalho:null`;
    - quando Ana sobe para 1.500, `richest` é Ana e `changed` contém `richest`;
    - Beto empata com Ana e Ana continua `richest`, sem `changed`;
    - Ana cai e Beto passa a ser o `richest`.
  - Temporada:
    - `newSeason` grava no hall o campeão e o PASPALHO com nick e saldo;
    - depois, `season()` vale 2, `get` volta a 1.000 e os títulos são null.
  - `ranking` ordena por saldo e inclui contas que não têm carteira.
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar. `titles` compara com `casino_titles`:
  - existe título só quando há um único máximo ou um único mínimo diferente dos outros;
  - num empate, mantém quem já tinha, se essa pessoa estiver no empate;
  - grava os novos donos e devolve `changed`.
- [ ] **Passo 4:** os testes passam.
- [ ] **Passo 5:** commit com a mensagem "Cassino: carteiras, ranking e temporadas".

### Tarefa 4: poder "Gerenciar cassino"

**Arquivos:**
- Modificar: `src/shared/powers.ts`, `src/worker/people.ts` (construtor), `README.md` (tabela de poderes).
- Teste: `test/worker/people.test.ts`.

**Interfaces produzidas:** `POWERS.CASINO = 256`, `ALL_POWERS = 511`, e em `POWER_LABELS` a entrada `[POWERS.CASINO, "Gerenciar cassino", "Começar uma nova temporada e perdoar dívidas"]`.

- [ ] **Passo 1: teste que falha.** Um banco criado com a tag Admin em 255 passa a ter `perms` = 511 depois de `new People(sql)`. Para simular, crie com `People`, rode `UPDATE tags SET perms = 255 WHERE fixed = 1` e reabra `new People(sql)`. Além disso, `actor("ana")` tem `POWERS.CASINO`.
- [ ] **Passo 2:** o teste falha.
- [ ] **Passo 3:** fazer as constantes e, no construtor de `People`, rodar `UPDATE tags SET perms = ? WHERE fixed = 1` com `ALL_POWERS`.
- [ ] **Passo 4:** os testes passam. A tela de cargos mostra o poder novo sozinha, porque usa `POWER_LABELS`.
- [ ] **Passo 5:** commit com a mensagem "Poder Gerenciar cassino".

### Tarefa 5: a mesa (máquina de estados)

**Arquivos:**
- Criar: `src/worker/casino/table.ts`
- Teste: `test/worker/casino-table.test.ts`

**Interfaces:**
- **Usa:** Tarefas 1, 2 e 3, sendo que de `Wallets` só `debit` e `credit`, por meio da interface `Bank`.
- **Produz** (os tipos públicos vão em `src/shared/protocol.ts`):
  ```ts
  export type Phase = "idle" | "betting" | "insurance" | "playing" | "dealer" | "settled";
  export type Action = "hit" | "stand" | "double" | "split";
  export interface PublicHand { cards: Card[]; bet: number; doubled: boolean; done: boolean; result?: "win" | "lose" | "push" | "blackjack" | "bust"; paid?: number }
  export interface PublicSeat { account: string; bet: { main: number; pairs: number; three: number } | null;
    hands: PublicHand[]; active: number | null; insurance: number | null; side?: { pairs?: PairKind; three?: ThreeKind; paid: number }; streak: number }
  export interface TableView { phase: Phase; seats: (PublicSeat | null)[]; dealer: { cards: (Card | null)[]; total: number | null };
    turn: { seat: number; hand: number } | null; deadline: number | null; shuffled: boolean; round: number }
  export interface Bank { debit(account: string, n: number): void; credit(account: string, n: number, win?: number): void }
  export class Table {
    static fromJSON(json: string): Table; toJSON(): string;
    constructor(shoe?: () => Shoe);                     // fábrica de sapato (viciado nos testes/e2e)
    view(): TableView;                                  // carta virada = null até a fase "dealer"
    sit(account: string, seat: number): void;           // cadeira ocupada / já sentado => erro em português
    stand(account: string): void;                       // levanta; com mão em jogo, vira stand e sai ao fim da rodada
    bet(bank: Bank, account: string, main: number, pairs: number, three: number, now: number): void;
    insurance(bank: Bank, account: string, take: boolean, now: number): void;
    act(bank: Bank, account: string, action: Action, now: number): void;
    tick(bank: Bank, now: number): void;                // aplica prazos vencidos (fecha apostas, stand automático, idle)
    wake(): number | null;                              // próximo prazo, para o alarm
    settledRound(): number | null;                      // número da rodada que acabou de ser paga (para títulos/temporada)
  }
  ```
- **Fluxo:**
  1. A primeira aposta leva de `idle` para `betting`, com prazo de 15 s. As apostas fecham quando todos os sentados apostaram ou no prazo.
  2. Distribuição: duas cartas para cada aposta, uma aberta e uma virada para o dealer. Logo em seguida as laterais são pagas.
  3. Se a carta aberta do dealer for Ás, vem a fase `insurance`, com 20 s. Depois o *peek*: se o dealer tiver blackjack, a rodada vai direto para o pagamento.
  4. Vez das mãos, da cadeira 1 à 7, com 20 s cada.
  5. O dealer compra com `dealerHits`.
  6. Pagamento.
  7. `settled`. Na próxima aposta volta a `betting`. Se `pastCut`, o sapato é trocado e `shuffled` fica true na view.
- A aposta é debitada no `bet`. Dobrar e dividir debitam o valor extra. Os créditos saem no pagamento. A cada vez perdida soma 1 em `idle`, e com 2 a pessoa é levantada. Sentar exige não estar preso: isso é conferido no `Room` (Tarefa 6), não aqui.

- [ ] **Passo 1: testes que falham** (sapato viciado e banco falso em memória).
  - **Jogadas básicas:**
    - A aposta 100 e o sapato distribui [jogador 10, dealer 9, jogador Q, dealer 7 (virada)]. A para e o dealer fica em 16 → compra 5 → 21. A perde e o banco fica com −100.
    - Blackjack paga 250 (aposta + 3:2).
    - Empate devolve 100.
    - Dobrar debita mais 100 e recebe só uma carta.
    - Dividir 8,8 gera duas mãos. Ases divididos recebem uma carta cada, e Ás com 10 depois de dividir paga 1:1.
    - Com 4 mãos, `split` é recusado.
  - **Seguro:** com o Ás do dealer à mostra, o seguro de 50 rende 150 se o dealer tiver blackjack.
  - **Laterais:** Perfect Pairs 8♥8♥ com 10 rende 260 (10 + 25×10). 21+3 rende conforme a tabela.
  - **O que o cliente vê:** `view().dealer.cards[1]` é null antes de `dealer`.
  - **Prazos:**
    - `tick` depois de 20 s para a mão;
    - duas vezes seguidas perdidas levantam a pessoa;
    - as apostas fecham sozinhas aos 15 s, ou antes, quando todos apostaram.
  - **Estado salvo:** `fromJSON(toJSON())` no meio da vez continua igual.
  - **Ações fora da hora:** fora da vez, `act` dá "Não é a sua vez". Apostar fora dos limites dá "Aposta entre 10 e 500".
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar. A mesa não conhece SQL, só o `Bank`, e não conhece o relógio, só o `now` recebido.
- [ ] **Passo 4:** os testes passam.
- [ ] **Passo 5:** commit com a mensagem "Cassino: mesa".

### Tarefa 6: a mesa dentro da sala (servidor e protocolo)

**Arquivos:**
- Criar: `src/worker/casino/index.ts`, com a classe `Casino` que junta `Table`, `Wallets`, a gravação e os títulos.
- Modificar:
  - `src/worker/room.ts`: handlers, `alarm`, entrada na sala, remover conta e prisão;
  - `src/worker/people.ts`: `postSystem`;
  - `src/shared/protocol.ts`;
  - `vite.config.ts`: a variável `CASINO_SHOE` só na configuração local.
- Teste: `test/worker/casino.test.ts`.

**Interfaces:**
- **Usa:** Tarefas 3, 4 e 5.
- **Produz:**
  - `People.postSystem(text: string): void`. Põe o aviso na fila com `who = "3bmp"`, nick "3BMP", avatar null e prioridade normal, sem cooldown.
  - `Casino`:
    ```ts
    constructor(sql: SqlStorage, shoe?: string)
    view(): TableView
    ranking(accounts: string[]): Ranking
    hall(): HallEntry[]
    handle(op, account, args, now): { announce: string[] }
    wake(): number | null
    tick(now): { announce: string[] }
    requestSeason(by: string): { announce: string[] }
    remove(account: string): void
    ```
    - Grava `table.toJSON()` em `casino_state(id=1, json)` depois de toda mudança.
    - Pede os títulos depois de cada pagamento, empréstimo, pagamento de dívida, perdão e temporada, e transforma `changed` nos textos da spec.
    - A temporada pedida no meio da rodada fica marcada em `casino_meta.pending_season` e é aplicada no `settled`.
  - **Pedidos novos** em `Requests`, todos com `out: {}`:
    - `casinoSit {seat}`, `casinoStand {}`;
    - `casinoBet {main, pairs, three}`, `casinoInsurance {take}`, `casinoAct {action}`;
    - `casinoLoan {}`, `casinoRepay {}`;
    - `casinoForgive {account}`, que exige `POWERS.CASINO`;
    - `casinoSeason {}`, que exige `POWERS.CASINO`;
    - `casinoHall {} → { hall: HallEntry[] }`.
  - **Mensagens novas** do servidor: `{ t: "casino"; table: TableView; ranking: Ranking }`. Ela é enviada para todos depois de cada mudança e no `welcome`.
  - **`alarm()`:** chama `casino.tick(now)` e depois `showBanner()`. Agenda `min(banner.wake, casino.wake())`. `showBanner` também precisa agendar considerando `casino.wake()`.
  - **Prisão:** `casinoSit` com a conta presa dá "Na prisão não dá para sentar na mesa". `jail` com `on` chama `casino.stand(account)`.
  - **`removeAccount`:** chama `casino.remove(account)`.

- [ ] **Passo 1: testes que falham** (`Casino` com `memorySql()` e sapato viciado).
  - Rodada completa com dois jogadores: as carteiras batem com o esperado e a gravação recarrega (`new Casino(sql)` continua a rodada).
  - Títulos: o anúncio "👑 … é o mais rico do 3BMP (… fichas)" aparece só quando o dono muda.
  - Temporada pedida durante `playing` só vale depois do pagamento. O hall guarda os títulos de antes.
  - `forgive` gera "🙏 … perdoou a dívida de … (…)".
  - `remove` libera a cadeira no meio da vez.
- [ ] **Passo 2:** os testes falham.
- [ ] **Passo 3:** implementar `Casino` e ligar no `Room`. Em cada handler de mesa:
  1. `check` do poder, quando o pedido exige;
  2. `casino.handle`;
  3. `postSystem` de cada anúncio e `showBanner()`;
  4. `broadcastCasino()`;
  5. `setAlarm` do próximo prazo.

  O `CASINO_SHOE` vira um `vars` só no bloco `local` do `vite.config.ts`. A e2e define `process.env.CASINO_SHOE`. Em produção a variável não existe.
- [ ] **Passo 4:** `npx vitest run` e `npm run typecheck` passam. A e2e antiga continua "Tudo certo.".
- [ ] **Passo 5:** commit com a mensagem "Cassino: mesa na sala".

### Tarefa 7: estado no cliente e entrada na sala

**Arquivos:**
- Modificar:
  - `src/client/room.ts`: signals `casino` e `ranking`, e o tratamento de `t: "casino"`;
  - `src/client/ui/VoicePanel.tsx`: entrada **Cassino** abaixo da Prisão, com ícone e número de sentados;
  - `src/client/ui/Room.tsx`: terceira aba "Mesa" no centro.
- Criar:
  - `src/client/casino/open.ts`, com o signal `casinoOpen` guardado em `localStorage`;
  - `src/client/ui/CasinoLazy.tsx`, que faz `lazy(() => import("../casino/Table"))` com um fallback "Abrindo a mesa…".

**Interfaces produzidas:**
- `room.casino: Signal<TableView | null>` e `room.ranking: Signal<Ranking | null>`;
- `casinoOpen: Signal<boolean>`;
- abrir o Cassino põe a mesa no centro, ao lado das abas Telas e Chat, e a mesa continua viva por trás das outras abas.

- [ ] **Passo 1:** adicionar à e2e (`e2e/run.ts`, numa seção nova "Cassino", logo antes de "Cargos e moderação") o primeiro passo: Ana clica em `listitem "Cassino"` e `region "Mesa de blackjack"` aparece. No celular (`max-md`), as abas precisam aparecer também quando a mesa está aberta.
- [ ] **Passo 2:** a e2e falha nesse passo.
- [ ] **Passo 3:** implementar. O `Table.tsx` provisório só mostra `region "Mesa de blackjack"` com as cadeiras em texto.
- [ ] **Passo 4:** a e2e passa. Com `npx vite build`, `grep -L gsap dist/client/assets/index-*.js` lista o chunk principal, ou seja, o chunk principal não contém o GSAP.
- [ ] **Passo 5:** commit com a mensagem "Cassino: entrada na sala e aba da mesa".

### Tarefa 8: tela da mesa (layout, apostas, banca, ranking)

Antes de desenhar, use a skill frontend-design.

**Arquivos:**
- Criar em `src/client/casino/`:
  - `Table.tsx`: mesa, cadeiras e área do dealer;
  - `BetBar.tsx`: fichas 5/25/100/500, campos de principal, Perfect Pairs e 21+3, "Repetir aposta" e "Apostar";
  - `Actions.tsx`: Pedir, Parar, Dobrar, Dividir e Seguro, com a barra do prazo;
  - `Bank.tsx`: fichas, dívida e saldo, com "Pedir 1.000" e "Pagar 1.000";
  - `Ranking.tsx`: dialog com as abas "Ranking" e "Temporadas", coroa 👑 e selo PASPALHO 🤡, e os botões "Nova temporada" e "Perdoar dívida" só com `POWERS.CASINO`, ambos com `confirm`.
- Modificar: `package.json`, adicionando a dependência `gsap`.

**Interfaces:** usa `room.request("casino…")`, `room.casino` e `room.ranking`.

**Nomes acessíveis** (a e2e usa estes):
- `region "Mesa de blackjack"`;
- botão `"Sentar na cadeira N"`;
- `spinbutton "Aposta principal"`, `"Perfect Pairs"` e `"21+3"`;
- botões `"Apostar"`, `"Pedir"`, `"Parar"`, `"Dobrar"`, `"Dividir"`, `"Pedir 1.000"` e `"Pagar 1.000"`;
- `status` da banca com o texto `"Saldo: N"`;
- botão `"Ranking"`, `dialog "Ranking do Cassino"` e `list "Ranking"`, com cada linha mostrando o nick e o saldo;
- botões `"Nova temporada"` e `"Perdoar dívida de X"`.

- [ ] **Passo 1: e2e que falha** (sapato viciado definido no topo do `run.ts`, para a primeira rodada). Ana senta na 1 e Beto na 2. Ana aposta 100, com 10 em Perfect Pairs; Beto aposta 50.
  - Os dois veem as cartas.
  - Ana tem par perfeito e vê "Perfect Pairs" pago.
  - Ana para; Beto pede e estoura.
  - Quando o dealer termina, a banca de Ana mostra o saldo esperado e a de Beto "Saldo: 950".
  - Caio, que só assiste, vê as mesmas cartas e não vê os botões de ação.
- [ ] **Passo 2:** a e2e falha.
- [ ] **Passo 3:** implementar o layout e a lógica de tela, ainda sem animação. No celular as cadeiras viram uma fileira rolável. Quando `shuffled` vier true, a mesa mostra "Baralho novo embaralhado". Por ora, as cartas são o componente `Card` da Tarefa 9 num stub de texto.
- [ ] **Passo 4:** a e2e passa.
- [ ] **Passo 5:** e2e de banca e ranking.
  1. Beto pede 1.000 emprestados, e o ranking mostra os empréstimos.
  2. Ana, com o poder, perdoa a dívida de Beto, e o banner mostra "🙏 Ana perdoou a dívida de Beto (1.000)".
  3. Ana faz "Nova temporada", e todos voltam a 1.000. A aba Temporadas mostra a temporada 1.

  Depois, rodar a e2e completa.
- [ ] **Passo 6:** commit com a mensagem "Cassino: tela da mesa, banca e ranking".

### Tarefa 9: cartas, animações e sons

**Arquivos:**
- Criar em `src/client/casino/`:
  - `Card.tsx`: SVG gerado em código, com índices grandes, pips e figuras simples originais, verso com `/crest.webp` e duas faces com `backface-visibility`;
  - `motion.ts`: timelines GSAP de distribuição em arco do sapato até a mão, giro da carta virada, fichas empilhando e voando, contador rolando, tremor no estouro, partículas no blackjack e "N seguidas 🔥";
  - `sounds.ts`: carta, ficha, blackjack e estouro com WebAudio, respeitando `sounds` de `src/client/people.ts`.
- Modificar: `Table.tsx` e `BetBar.tsx`, para disparar as animações quando a `TableView` muda (comparando com a view anterior).

**Regras:**
- só `transform` e `opacity`, com `will-change` só durante a animação;
- `gsap.matchMedia("(prefers-reduced-motion: reduce)")` troca tudo por fades de 150 ms;
- `document.hidden` chama `gsap.globalTimeline.pause()`;
- brilho holográfico por CSS (`perspective` + `rotateX/Y` com o mouse), desligado no toque.

- [ ] **Passo 1:** e2e de não regressão. Com `reducedMotion: "reduce"` no contexto de Caio, a rodada da Tarefa 8 continua passando e as cartas chegam ao estado final em menos de 1 s depois de cada mudança.
- [ ] **Passo 2:** implementar.
- [ ] **Passo 3:** testar a fluidez com screenshots (`SHOTS=<dir>`) e com um `PerformanceObserver` de `longtask` instalado na página pela e2e. Durante a distribuição não pode haver tarefa longa acima de 50 ms. Conferir os screenshots com a skill frontend-design.
- [ ] **Passo 4:** a e2e completa passa.
- [ ] **Passo 5:** commit com a mensagem "Cassino: cartas, animações e sons".

### Tarefa 10: fechamento

**Arquivos:**
- Modificar: `README.md` (seção Cassino, com regras, pagamentos, fichas, temporadas e poder) e `e2e/run.ts`.

- [ ] **Passo 1:** e2e do prazo, encurtado por `CASINO_TURN_MS`, outra variável só do `vite.config.ts` local. Caio senta, aposta e não age: depois de duas rodadas ele é levantado.
- [ ] **Passo 2:** e2e de prisão: Caio preso não consegue sentar e vê "Na prisão não dá para sentar na mesa".
- [ ] **Passo 3:** verificação completa:
  - `npm run typecheck`;
  - `npx vitest run`;
  - e2e completa: "Tudo certo.";
  - `npm run test:desktop`: "Tudo certo.";
  - `vite build`: o chunk principal sem `gsap`.
- [ ] **Passo 4:** `npm run deploy`, conferir que o site responde 200, commit com a mensagem "Cassino: documentação e testes finais" e `git push`.
