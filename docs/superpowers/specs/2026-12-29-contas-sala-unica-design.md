# Contas, sala única e cargos com poderes

Data: 2026-12-29

## Por que

O 3BMP é usado por um grupo fixo de amigos (4 pessoas em geral, 10 no máximo).
Hoje quem sabe a senha cria salas à vontade, cada uma com um link novo, e
ninguém tem identidade: o id muda a cada visita, as tags e o limite de avisos
se apoiam no apelido, e qualquer um pode entrar com o apelido de outro e
"herdar" as tags dele.

O dono quer:

- **uma sala só**, sempre no mesmo endereço, sem salas infinitas;
- **contas**: login e senha, com apelido, foto e tags presas à conta;
- **ser admin**, com poder de moderar (tirar da sala, mover entre canais,
  silenciar, editar e apagar mensagens);
- **cargos com poderes, como no Discord**, criados por ele e atribuídos a
  quem ele quiser.

## Objetivos

1. Endereço único: `https://3bmp.afonsoschleder.com/` é a sala.
2. Cadastro protegido pelo código de convite; depois, login próprio.
3. Identidade estável: tudo que hoje se guia pelo apelido passa a se guiar
   pela conta.
4. Tags podem carregar poderes (viram cargos). A tag Admin tem todos.
5. Moderação: tirar da sala, mover entre canais de voz, silenciar o microfone
   de alguém, editar e apagar mensagens de outros, controlar os avisos e
   gerenciar contas.
6. Todo mundo pode editar as próprias mensagens.

## Fora do escopo

- Banir. "Tirar da sala" derruba a pessoa e encerra o login dela, mas ela pode
  entrar de novo com usuário e senha.
- Hierarquia completa de cargos (quem está acima de quem), além da regra do
  Admin descrita abaixo.
- E-mail, recuperação de senha por e-mail, login com Google ou Discord.
- Várias salas. Também não migra o histórico das salas antigas.

## O que seria um fracasso mesmo funcionando

- O dono ficar trancado para fora (perder o Admin, ou alguém conseguir
  tirá-lo).
- Alguém conseguir se dar poderes sozinho.
- Fotos e arquivos do chat ficarem acessíveis sem login.
- Senhas guardadas de um jeito que um vazamento do banco as revele.
- Entrar ficar mais chato do que hoje: o login tem que durar e a sala tem que
  abrir direto para quem já está logado.

## Abordagens consideradas

1. **Tudo no SQLite da própria sala (escolhida).** A sala única já guarda
   chat, fotos, tags e avisos no SQLite do Durable Object. Contas e sessões
   entram no mesmo banco. Uma peça só, sem serviço novo nem custo extra,
   e sobra capacidade para 10 pessoas.
2. **Banco separado (D1) para as contas.** Ajudaria se um dia houvesse várias
   salas, mas é mais uma peça para configurar e o perfil ficaria separado do
   resto. Não compensa.
3. **Login com Google ou Discord.** O dono pediu login e senha próprios, e
   isso traria dependência e configuração de OAuth. Descartada.

O dono escolheu a 1.

## Decisões do dono

### Sala única

- A sala é o Durable Object `ROOMS.idFromName("grupo")`. Começa com histórico
  vazio. As salas antigas ficam paradas e não são migradas.
- Links antigos `/s/<id>` levam para `/` (redirecionamento no cliente e no
  Worker).
- Acaba a criação de salas: `POST /api/rooms`, `access.ts` (ids assinados) e
  o `CREATE_LIMIT` deixam de existir no caminho de criação.

### Código de convite

- É a `ROOM_PASSWORD` atual (e `DEV_ROOM_PASSWORD` em desenvolvimento).
  Só é pedido no cadastro. Não muda nada no deploy.

### Contas

- **Usuário**: o login. Fixo e único, minúsculo, 3 a 20 caracteres
  `[a-z0-9_.-]`.
- **Apelido**: o nome que aparece na sala. A pessoa troca quando quiser,
  com as regras atuais de `cleanNick`.
- **Senha**: mínimo 8 caracteres. Guardada com PBKDF2-SHA256 (100 mil
  iterações, o máximo que o Workers aceita), com sal aleatório por conta.
  Nunca em texto.
- **Login dura 90 dias por navegador**, num cookie `HttpOnly; Secure;
  SameSite=Lax; Path=/`. O token da sessão é aleatório. No banco fica só o
  hash dele. A sessão é renovada quando usada perto do fim.
- **5 tentativas erradas bloqueiam o login daquele usuário por 15 minutos.**
  Também há limite por IP (rate limit do Cloudflare) para cadastro e login.
- Cada pessoa pode trocar a própria senha (pedindo a atual), o apelido e a
  foto.
- A foto fica no servidor, presa à conta. Some o esquema atual de guardar a
  foto no `localStorage` e reenviar a cada entrada.

### Admin e "esqueci a senha"

- Não há e-mail. Quem tem o poder "Gerenciar contas" gera uma senha nova para
  alguém pelo cartão da pessoa. A senha nova aparece uma vez para quem gerou
  repassar, e todas as sessões da pessoa caem. Esse poder também remove
  contas.
- A conta do dono vira admin pelo usuário definido na variável de deploy
  `ADMIN_USERNAME`. Quando essa conta é criada (ou entra), ganha a tag Admin.

### Cargos são tags com poderes

- Uma tag sem nenhum poder marcado continua livre: qualquer um cria, edita,
  apaga e atribui, como hoje.
- Uma tag com algum poder marcado é um **cargo**. Só quem tem "Gerenciar
  cargos" cria, edita, apaga, atribui ou tira cargos. Também só quem tem esse
  poder pode marcar poderes numa tag.
- No cartão, os cargos aparecem junto das tags, com a cor de cada um.
- Na lista lateral, o nome da pessoa ganha a cor do cargo dela. Se ela tiver
  vários, vale a do cargo criado primeiro, que funciona como o "mais alto".

Os poderes:

| Poder | O que permite |
|---|---|
| Gerenciar cargos | Criar, editar e apagar cargos; atribuir e tirar cargos |
| Tirar da sala | Derrubar a pessoa e encerrar o login dela; ela pode entrar de novo |
| Mover pessoas | Mudar alguém de canal de voz, ou tirá-la do canal de voz |
| Silenciar | Silenciar o microfone de alguém para todos; a pessoa não reativa sozinha |
| Editar mensagens | Editar mensagens de outros |
| Apagar mensagens | Apagar mensagens de outros |
| Avisos | Mandar aviso sem esperar 10 min, furar a fila e derrubar o aviso no ar |
| Gerenciar contas | Gerar senha nova para alguém e remover contas |

### A tag Admin

- Já vem criada, com todos os poderes. Não pode ser apagada nem perder
  poderes.
- Quem não tem Admin não usa nenhum poder contra quem tem Admin (não tira,
  não move, não silencia, não edita nem apaga mensagens dele, não mexe na
  conta dele, não tira o Admin dele).
- Só quem tem Admin dá ou tira a tag Admin.
- O último Admin não pode perder a tag nem ter a conta removida.

### Editar mensagens

- Todo mundo pode editar as próprias mensagens de texto. A mensagem mostra
  "(editada)".

## Como funciona (proposta de construção)

### Rotas HTTP (Worker → Durable Object da sala)

- `POST /api/register` `{ invite, username, password, nick }` → cria a conta,
  abre a sessão (cookie) e devolve o perfil.
- `POST /api/login` `{ username, password }` → abre a sessão.
- `POST /api/logout` → encerra a sessão deste navegador.
- `GET /api/me` → perfil de quem está logado, ou 401.
- `GET /api/room` (WebSocket) → a sala. Exige sessão válida pelo cookie.
- `/api/files/...` e `/api/avatars/...` → passam a exigir sessão também para
  ler (o `<img>` manda o cookie na mesma origem). Some o `X-Token`.
- Todas as rotas que mudam algo continuam exigindo `Origin` igual ao host.

### Banco (SQLite da sala)

- `accounts(id INTEGER PK, username UNIQUE, nick, avatar, salt, hash, created,
  failed, locked_until)`
- `sessions(hash PK, account, expires)`
- `tags` ganha `perms INTEGER` (bits dos poderes) e `fixed INTEGER` (Admin).
- `tagged.who` passa a ser o id da conta.
- `banner_next.who` passa a ser o id da conta.
- `messages` ganha `edited INTEGER` e guarda o id da conta como autor.
- As reações passam a usar o id da conta.

### Identidade na sala

- O `Member` anexado ao WebSocket passa a carregar o id da conta. O `hello`
  deixa de mandar apelido e token: o servidor sabe quem é pelo cookie.
- Abrir a sala em outra aba derruba a aba anterior, como hoje.
- Remover uma conta ou tirar alguém da sala derruba o WebSocket com um código
  próprio, e o cliente volta para a tela de login com uma mensagem.

### Moderação na sala

- **Mover**: o servidor muda `voice.channel` no anexo da pessoa e avisa todo
  mundo. O cliente da pessoa acompanha o canal novo. Os outros reconectam o
  áudio pela regra de sempre (só se ouve quem está no mesmo canal).
- **Silenciar**: o servidor marca a pessoa como silenciada pela moderação.
  Quem ouve corta o áudio dela no próprio navegador, então um cliente
  alterado não fura o silêncio. O cliente dela desliga o microfone e trava o
  botão.
- **Editar e apagar**: novas operações no WebSocket, que validam o poder (ou
  a autoria) no servidor.

## Decisões tomadas por mim (Claude) depois da revisão

- **Ninguém se dá poderes sozinho.** Quem tem "Gerenciar cargos" só marca, num
  cargo, poderes que ele mesmo tem, e não mexe nos próprios cargos. O Admin é
  a exceção: pode tudo, inclusive consigo mesmo, menos tirar o último Admin.
- **Proteção da conta do admin.** `ADMIN_USERNAME` vai como *secret* do
  Wrangler (não aparece no repositório público), então os amigos não sabem
  qual usuário seria admin. O dono cria a conta logo depois do deploy, antes
  de passar o código de convite.
- **O silêncio da moderação fica na conta.** Recarregar a página não tira.
  Só quem tem o poder "Silenciar" tira.
- **Apelidos são únicos** (sem diferenciar maiúsculas), conferidos no
  cadastro e na troca. Assim ninguém se passa por outro.
- **Mensagens mostram o apelido e a foto atuais do autor.** Se a conta foi
  removida, mostram o apelido e a foto da época, guardados na mensagem.
- **Conta removida:** as mensagens ficam; sessões, cargos, tags, reações e o
  lugar na fila de avisos dela somem.

## Contas fora da sala (decisão do dono)

As duas coisas:

- **Lista de contas nas configurações**, visível só para quem tem "Gerenciar
  contas". Mostra todas as contas (online e offline), com as ações de conta
  (gerar senha nova, remover) e de cargos.
- **Pessoas offline na barra lateral**, numa seção "Fora da sala" recolhida
  por padrão, para todos. O cartão de quem está offline abre normalmente
  (foto, tags, cargos, ações de moderação que fazem sentido offline).

Para isso o servidor manda a lista de todas as contas (id, apelido, foto,
silenciado) junto do estado da sala.

## Deixado para quem constrói

- Layout das telas de entrar e de cadastro, e do editor de poderes do cargo
  (dentro do seletor de tags já existente).
- Mensagens de erro exatas.
- Onde ficam no cartão os botões de moderação ("Tirar da sala", "Mover
  para…", "Silenciar para todos", "Gerar senha nova", "Remover conta").
- Como reescrever o e2e (`e2e/run.ts`) para cadastrar e logar as pessoas de
  teste, mantendo a cobertura atual e testando os poderes.
- O README.
