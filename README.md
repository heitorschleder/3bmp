# 3BMP

Compartilhamento de tela do 3º Batalhão Marreta Preta, feito para gastar o mínimo. Roda no navegador, numa sala única com contas: cada pessoa cria a sua com o código de convite do grupo e depois entra com usuário e senha.

## Rodar

Precisa do Node 22 (`nvm use`).

```sh
npm install
npm run dev               # tudo local, sem Cloudflare (convite: 3bmp, admin: usuário "admin")
npm run dev:cloudflare    # vídeo pela Cloudflare, precisa do .dev.vars
npm test                  # testes de unidade
npm run test:e2e          # três Chromes numa sala, com vídeo de verdade
```

Para testar sozinho, crie duas contas em duas janelas anônimas (o login fica num cookie). Para expor o servidor local por um túnel (`cloudflared tunnel --url http://localhost:5173`), troque o convite: `DEV_ROOM_PASSWORD=outra npm run dev`. Em outros aparelhos a captura exige HTTPS, então faça o deploy.

O SFU de desenvolvimento só prova que tudo funciona. Para medir qualidade e latência, use a Cloudflare.

## Usar a Cloudflare

1. No painel da Cloudflare, crie um app em **Realtime > SFU**. Anote o App ID e o token.
2. `cp dev.vars.example .dev.vars`, preencha os dois valores e escolha a `ROOM_PASSWORD` (o código de convite) e o `ADMIN_USERNAME`.
3. `npm run dev:cloudflare`

## Publicar

```sh
npx wrangler login
npm run deploy
npx wrangler secret put ROOM_PASSWORD
npx wrangler secret put ADMIN_USERNAME
npx wrangler secret put REALTIME_APP_ID
npx wrangler secret put REALTIME_APP_SECRET
```

Opcional, para quem está em rede que bloqueia UDP: crie uma chave em **Realtime > TURN** e cadastre `TURN_KEY_ID` e `TURN_KEY_SECRET` do mesmo jeito.

O vídeo conta na franquia da sua conta (1.000 GB por mês, depois US$ 0,05 por GB), por isso só entra quem tem conta, e criar conta exige o código de convite (`ROOM_PASSWORD`). Use um código longo. Trocar o código não derruba ninguém: só muda o que se pede para criar contas novas. Sem `ROOM_PASSWORD` configurada, o servidor recusa tudo.

O `ADMIN_USERNAME` ganha a tag Admin quando a conta é criada ou entra. Ele é um *secret* para não aparecer no repositório: crie essa conta logo depois do primeiro deploy, antes de passar o convite.

O limite de pessoas conectadas é `MAX_PEERS`, no `wrangler.jsonc`.

### Contas

O endereço é sempre o mesmo, e links antigos (`/s/...`) levam para ele. O usuário é o login e não muda; o apelido é o nome na sala, e cada um troca o seu (e a foto e a senha) no próprio cartão. Dois não podem ter o mesmo apelido.

As senhas ficam só como PBKDF2-SHA256 com sal, no SQLite do Durable Object. O login dura 90 dias por navegador, num cookie `HttpOnly`, e é renovado quando usado. Cinco senhas erradas seguidas bloqueiam o usuário por 15 minutos. Não há e-mail: quem esquecer a senha pede a quem gerencia contas, que gera uma nova pelo cartão (ou pela lista **Contas**, no rodapé). Fotos e arquivos do chat só abrem com login.

### Teto mensal de tráfego

Para não sair da franquia grátis, o 3BMP soma o vídeo que cada navegador recebe e, ao chegar em `USAGE_LIMIT_GB` (900 por padrão), recusa novas transmissões e novas telas abertas até o ciclo virar. Quem já está assistindo continua. O total aparece no rodapé com **Estatísticas** ligado (e sempre, depois de 80%) e em `/api/usage`.

A conta é feita pelos navegadores, com 10% a mais para cobrir o que eles não veem. É uma estimativa, não a fatura: confira o uso real no painel da Cloudflare, em **Realtime**. Se o ciclo de cobrança da sua conta não começa no dia 1, ajuste `USAGE_RESET_DAY` no `wrangler.jsonc`.

### Canais de voz

Toda sala tem os canais de voz Geral, Partida, Partida 2, Partida 3 e Conversa, no estilo do Discord: clique para entrar, desligue o microfone ou pare de ouvir pelos botões do painel. A voz usa o mesmo SFU das telas, em Opus mono de até 40 kbps com DTX (quase nada no silêncio), e entra na conta do teto mensal.

Quem passa `VOICE_IDLE_MINUTES` (30 por padrão, no `wrangler.jsonc`) sem falar sai sozinho do canal, com um aviso um minuto antes. Microfone desligado conta como sem falar.

No botão de teclado, ao lado do microfone, dá para definir um atalho para ligar e desligar o microfone (só funciona com a janela do 3BMP em foco: com o jogo em primeiro plano o navegador não recebe as teclas), escolher a supressão de ruído (por padrão a GTCRN, uma rede neural que roda no navegador e tira teclado e cliques; há também RNNoise, só a do navegador ou nenhuma, e a opção de ouvir a própria voz para comparar) e os sons de quando alguém entra ou sai do seu canal de voz, e a trombeta de quando entra um aviso no topo.

Clicar em alguém abre o cartão da pessoa: volume da voz dela só para você (de 0 a 200%), as tags e os cargos, as ações de moderação que você pode usar e, no seu cartão, apelido, foto e senha. Quem não está conectado aparece em **Fora da sala**, no fim da lista.

### Tags, cargos e avisos

Qualquer pessoa cria tags com nome e cor e põe em qualquer um, pelo cartão. Uma tag com poderes marcados vira **cargo**, como no Discord, e o nome de quem tem cargo ganha a cor dele na lista. Os poderes:

| Poder | O que permite |
|---|---|
| Gerenciar cargos | Criar, editar e apagar cargos, e dar ou tirar cargos |
| Tirar da sala | Derrubar alguém e encerrar o login dela (ela pode entrar de novo) |
| Mover pessoas | Mudar alguém de canal de voz (pelo cartão ou arrastando o nome até outro canal), ou tirar do canal; mandar para a Prisão e soltar |
| Silenciar | Silenciar o microfone de alguém para todos, até alguém tirar o silêncio |
| Editar mensagens | Editar mensagens de outros |
| Apagar mensagens | Apagar mensagens de outros |
| Avisos | Mandar aviso sem esperar, furar a fila e derrubar o aviso no ar |
| Gerenciar contas | Trocar o apelido, gerar senha nova e remover contas |
| Gerenciar cassino | Começar uma nova temporada e perdoar dívidas |

A **Prisão** fica embaixo dos canais de voz. Quem tem Mover pessoas arrasta alguém para lá (ou usa o cartão da pessoa). Lá não tem canal de voz nem como começar a compartilhar a tela; quem já estava compartilhando continua. A prisão fica gravada na conta, então sair e entrar de novo não solta: para soltar, arraste a pessoa da Prisão para um canal ou use "Soltar da prisão". Depois de 15 segundos a pessoa é solta sozinha e volta para o canal de voz em que estava quando foi presa (o painel mostra a contagem). Se não estava em nenhum, só é solta e entra no canal que quiser. Cada conta mostra quantas vezes foi para a prisão.

A tag **Admin** já vem criada, com todos os poderes, e não pode ser apagada. Quem gerencia cargos só dá poderes que tem e não mexe nos próprios cargos. Ninguém sem Admin usa poderes contra um Admin, só um Admin dá ou tira o Admin, e o último Admin não perde a tag. Tudo isso é conferido no servidor (`src/shared/powers.ts` e `src/worker/people.ts`). O silêncio é aplicado por quem ouve: ninguém abre a voz de quem está silenciado.

O botão Aviso manda uma mensagem para o banner no topo da sala. Cada aviso fica 30 segundos, eles entram numa fila e cada conta manda um a cada 10 minutos. O Durable Object passa a fila adiante com um alarme.

### Chat de texto

Toda sala tem o canal de texto `bate-papo` e um chat para cada canal de voz. Dá para colar, arrastar ou anexar imagens, GIFs e vídeos MP4 ou WebM de até 10 MB, e links do GIPHY ou de imagens aparecem como imagem. Fotos JPEG e PNG grandes são reduzidas no navegador antes do envio, e o JPEG perde os metadados (como o local da foto).

Links do Klipy (`https://klipy.com/gifs/...`) viram o GIF, pela API oficial do Klipy: crie uma chave gratuita no painel de parceiros do Klipy e guarde com `wrangler secret put KLIPY_API_KEY`. Sem a chave, o link fica como link. O seletor de emojis (reações e o botão de emoji da mensagem) tem todos os emojis até a versão 15, com busca em português, recentes e categorias; a lista vem do `emojibase-data` e é gerada por `node scripts/emojis.ts`.

Para conversar em particular, abra o cartão da pessoa e clique em **Mandar mensagem**. A conversa aparece em "Mensagens privadas", no alto da lista de canais, e só as duas pessoas recebem as mensagens: os poderes de editar e apagar mensagens dos outros não valem lá. Quem recebe ouve o som de marcação e vê um aviso, a menos que já esteja com a conversa aberta. O X ao lado de uma conversa a fecha só para você, sem apagar nada; ela volta quando chega mensagem nova, pelo cartão da pessoa ou pela busca.

**Buscar mensagens**, no alto da lista de canais, procura em todos os canais e nas suas conversas privadas (inclusive as fechadas), sem ligar para acento nem maiúscula. Clicar num resultado abre o canal com a mensagem destacada, carregando o histórico até ela se for antiga.

Para marcar alguém, escreva `@` e o login (`@heitorschleder`): a lista que abre completa pelo login ou pelo apelido (setas e Enter ou Tab). A mensagem guarda o login e mostra o apelido atual. Quem é marcado ouve um som próprio, vê um aviso com **Ver** e a mensagem destacada, e com a janela fora de foco recebe uma notificação do sistema (o navegador pede a permissão depois da primeira mensagem que a pessoa envia).

O histórico fica no SQLite do Durable Object da sala: as últimas 2000 mensagens de cada canal e até 300 MB de arquivos, que somem depois de 60 dias ou quando o espaço acaba (a mensagem fica, sem o arquivo). Quem escreveu pode editar e apagar a própria mensagem; a editada mostra "(editada)".

## Cassino

Uma mesa de blackjack na própria sala, com o dealer sempre no software e **7 cadeiras**. Abra pelo **Cassino**, embaixo da Prisão: a mesa vira uma aba ao lado de Telas e Chat, e a voz e as telas continuam. Qualquer um assiste; para jogar, sente numa cadeira livre. Quem está na Prisão assiste, mas não senta, e quem é preso sentado termina a mão e é levantado.

A rodada começa quando alguém sentado aposta, e os outros têm 15 s para apostar. Cada mão tem 20 s para jogar; quando o tempo acaba, ela para, e quem deixa acabar em duas rodadas seguidas é levantado. Quem fica 5 minutos sentado sem apostar nem jogar também sai da cadeira, para liberar o lugar.

### Regras e pagamentos

Oito baralhos, reembaralhados quando passam de ~75%. O dealer para em todo 17, inclusive o mole, e com Ás ou 10 à mostra confere o blackjack antes da vez dos jogadores. Na vez dele, o dealer vira a carta escondida e puxa uma carta de cada vez. Blackjack paga 3 para 2, vitória 1 para 1 e empate devolve a aposta inteira. Dá para dobrar em quaisquer duas cartas (inclusive depois de dividir) e dividir pares até 4 mãos; 10, J, Q e K contam como iguais, e Ases divididos recebem uma carta só. O seguro, contra Ás do dealer, custa metade da aposta e paga 2 para 1. Não há desistência (surrender).

A aposta principal vai de 10 a 2.000 (as fichas são de 1, 5, 25, 50, 100, 500 e 1.000). O botão **All-in** põe todas as suas fichas na principal, mesmo passando de 2.000. Há também duas laterais opcionais de até 250 cada, pagas logo depois da distribuição:

| 21+3 (suas duas cartas e a aberta do dealer) | Paga | Perfect Pairs (suas duas primeiras cartas) | Paga |
|---|---|---|---|
| Trinca do mesmo naipe | 100:1 | Par perfeito (mesma carta e naipe) | 25:1 |
| Sequência do mesmo naipe | 40:1 | Par da mesma cor | 12:1 |
| Trinca | 30:1 | Par misto | 6:1 |
| Sequência | 10:1 | | |
| Mesmo naipe | 5:1 | | |

O Perfect Pairs pede o mesmo símbolo: K com Q não é par. Na sequência, o Ás vale na ponta baixa (A-2-3) ou na alta (Q-K-A).

Para apostar, arraste as fichas da barra até os campos acima das suas cartas: o do meio é a aposta principal, o da esquerda o Perfect Pairs e o da direita o 21+3. Clicar numa ficha também funciona: ela vai para o campo escolhido. O botão direito num campo tira a última ficha posta. As fichas da barra são as da sua banca, trocadas como no caixa (quem tem 1.000 recebe 500, 4×100, 50, 25, 4×5 e 5×1), e cada ficha apostada sai da pilha. Na mesa, cada aposta aparece como uma pilha com a cor de cada ficha: 1 branca, 5 vermelha, 25 verde, 50 azul, 100 preta, 500 roxa e 1.000 laranja.

### Fichas, ranking e temporadas

Não há dinheiro de verdade. Todo mundo começa com **1.000** fichas, e no alto da mesa, ao lado dos pontos, dá para pedir um empréstimo de 1.000 (um por dia, no horário de Brasília), pagar 1.000 da dívida ou quitar a dívida toda de uma vez. Os **pontos** contam só o que foi ganho: **pontos = fichas − dívida − 1.000 do começo**. Todo mundo começa com 0, e dá para ficar negativo.

O **Ranking** ordena todas as contas pelos pontos, com o número de empréstimos e o maior prêmio numa mão. Quem está sozinho no topo é o mais rico (👑) e quem está sozinho no fim é o **PASPALHO** (🤡). Num empate, o título fica com quem já o tinha (sem dono antes, continua sem dono); com todos nos mesmos pontos, ninguém tem título. Quando um desses títulos muda de dono, o banner da sala anuncia, com a trombeta.

Uma **Nova temporada** volta todos a 1.000 fichas, sem dívida e sem empréstimos (com rodada em andamento, vale ao fim dela). Os 3 primeiros e os 3 últimos da temporada que sai ficam guardados na aba **Temporadas** do Ranking. Começar uma temporada e **perdoar a dívida** de alguém (ela vai a zero, as fichas continuam) exigem o poder **Gerenciar cassino**. Ninguém ajusta as fichas de ninguém na mão.

As cartas e as fichas são decididas no servidor: a carta virada do dealer e a ordem do baralho não chegam ao navegador antes da hora.

## App para Windows

A pasta `desktop/` tem um app em Electron que abre o site publicado numa janela própria. Tudo o que muda no site chega ao app sem versão nova. O que ele acrescenta ao navegador:

- o atalho do microfone funciona com o jogo em foco (a tecla deixa de chegar ao jogo enquanto o app estiver aberto);
- a voz e os timers não são freados com a janela minimizada;
- abre junto com o Windows, escondido na bandeja (ligado por padrão; desliga clicando no ícone do 3BMP no canto do app);
- fica na **bandeja do sistema**, ao lado do relógio: fechar a janela só a esconde, e a voz e o atalho continuam. Clicar no ícone abre a janela; o botão direito tem **Abrir o 3BMP**, **Desligar/Ligar o microfone** (dentro de um canal de voz) e **Sair do 3BMP**. Com mensagem privada ou marcação não lida, o ícone ganha uma bolinha vermelha, e o ícone na barra de tarefas também. O Windows põe ícone novo nos ícones ocultos (a setinha ^); para deixar à vista, arraste o ícone para a barra;
- um seletor próprio de tela ou janela, com o som do computador inteiro (o site pede ao navegador para tirar desse som o que o próprio 3BMP toca).

Quando sai uma versão nova do app, ele baixa sozinho e o site pergunta num aviso: **Atualizar agora** fecha o app e abre de novo já atualizado; **Depois** não muda nada (a pergunta volta a cada 4 horas, e a versão nova entra no próximo **Sair do 3BMP**).

O instalador é montado pelo GitHub Actions (`.github/workflows/desktop.yml`) e publicado no GitHub Releases. Para lançar uma versão, suba `version` em `desktop/package.json` e crie a tag `v<versão>`. O app instalado se atualiza sozinho. O instalador não é assinado, então na primeira vez o Windows avisa: clique em **Mais informações** e **Executar assim mesmo**. Quem usa o site no Windows vê o link **Baixar o app para Windows**.

```sh
cd desktop && npm install
npm run dev               # o app apontando para o npm run dev (http://localhost:5173)
npm start                 # o app apontando para o site publicado
cd .. && npm run test:desktop   # abre o app, cria conta, liga o atalho e abre o seletor
```

## Como funciona

```
src/client   interface (Preact + shadcn/ui) e mídia
src/worker   a sala (Durable Object), contas, chamadas ao SFU e a mesa do Cassino (casino/)
src/shared   protocolo entre os dois
dev          SFU local de desenvolvimento
```

Quem transmite envia uma cópia só, e o SFU repassa para cada espectador sem recodificar. Há uma sala só, um Durable Object: quem está conectado e o que transmite fica nos próprios WebSockets, e contas, sessões, chat, tags e avisos ficam no SQLite dele. Só `src/worker/sfu.ts` conhece a API da Cloudflare.

Os componentes do shadcn/ui (`src/client/components/ui`) rodam no Preact pela camada `preact/compat`, configurada no `vite.config.ts`. Neles, use `className`, não `class`. A janela de compartilhar é carregada só quando alguém a abre.

O que mantém o consumo baixo:

- **Codec por hardware quando existe.** O modo automático pergunta ao navegador qual codec a máquina codifica por hardware e, sem nenhum, usa H.264, o mais leve por software. O SFU da Cloudflare só aceita H.264 no perfil Constrained Baseline, e o Chrome no Mac só usa hardware no perfil High. Por isso, no Mac, quem transmite codifica por software.
- **Espera.** Sem espectadores, o envio cai para 1 fps em miniatura. Não para de vez porque o SFU descarta tracks que ficam 30 s sem pacotes.
- **Só o que está aberto.** Cada pessoa recebe apenas as telas que abriu. Com a aba escondida por 10 s, telas sem som são pausadas.
- **Versão leve sob demanda.** A segunda resolução só é codificada enquanto alguém a usa.
- **Captura já no tamanho certo.** A redução acontece na captura, antes do encoder.

## Licença

[MIT](LICENSE)
