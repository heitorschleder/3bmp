# 3BMP

Compartilhamento de tela do 3º Batalhão Marreta Preta, feito para gastar o mínimo. Roda no navegador, e quem tem o link entra só com um nickname.

## Rodar

Precisa do Node 22 (`nvm use`).

```sh
npm install
npm run dev               # tudo local, sem conta (senha para criar salas: 3bmp)
npm run dev:cloudflare    # vídeo pela Cloudflare, precisa do .dev.vars
npm test                  # testes de unidade
npm run test:e2e          # três Chromes numa sala, com vídeo de verdade
```

Para testar sozinho, abra o link da sala em duas janelas. Para expor o servidor local por um túnel (`cloudflared tunnel --url http://localhost:5173`), troque a senha: `DEV_ROOM_PASSWORD=outra npm run dev`. Em outros aparelhos a captura exige HTTPS, então faça o deploy.

O SFU de desenvolvimento só prova que tudo funciona. Para medir qualidade e latência, use a Cloudflare.

## Usar a Cloudflare

1. No painel da Cloudflare, crie um app em **Realtime > SFU**. Anote o App ID e o token.
2. `cp dev.vars.example .dev.vars`, preencha os dois valores e escolha a `ROOM_PASSWORD`.
3. `npm run dev:cloudflare`

## Publicar

```sh
npx wrangler login
npm run deploy
npx wrangler secret put ROOM_PASSWORD
npx wrangler secret put REALTIME_APP_ID
npx wrangler secret put REALTIME_APP_SECRET
```

Opcional, para quem está em rede que bloqueia UDP: crie uma chave em **Realtime > TURN** e cadastre `TURN_KEY_ID` e `TURN_KEY_SECRET` do mesmo jeito.

O vídeo conta na franquia da sua conta (1.000 GB por mês, depois US$ 0,05 por GB), por isso criar salas exige a `ROOM_PASSWORD`. Use uma senha longa. Quem recebe o link entra sem senha, e o link continua valendo até você trocar a senha. Sem `ROOM_PASSWORD` configurada, o servidor recusa tudo.

O limite por sala é `MAX_PEERS`, no `wrangler.jsonc`.

### Teto mensal de tráfego

Para não sair da franquia grátis, o 3BMP soma o vídeo que cada navegador recebe e, ao chegar em `USAGE_LIMIT_GB` (900 por padrão), recusa novas transmissões e novas telas abertas até o ciclo virar. Quem já está assistindo continua. O total aparece no rodapé com **Estatísticas** ligado (e sempre, depois de 80%) e em `/api/usage`.

A conta é feita pelos navegadores, com 10% a mais para cobrir o que eles não veem. É uma estimativa, não a fatura: confira o uso real no painel da Cloudflare, em **Realtime**. Se o ciclo de cobrança da sua conta não começa no dia 1, ajuste `USAGE_RESET_DAY` no `wrangler.jsonc`.

### Canais de voz

Toda sala tem os canais de voz Geral, Partida e Conversa, no estilo do Discord: clique para entrar, desligue o microfone ou pare de ouvir pelos botões do painel. A voz usa o mesmo SFU das telas, em Opus mono de até 40 kbps com DTX (quase nada no silêncio), e entra na conta do teto mensal.

Quem passa `VOICE_IDLE_MINUTES` (30 por padrão, no `wrangler.jsonc`) sem falar sai sozinho do canal, com um aviso um minuto antes. Microfone desligado conta como sem falar.

No botão de teclado, ao lado do microfone, dá para definir um atalho para ligar e desligar o microfone (só funciona com a janela do 3BMP em foco: com o jogo em primeiro plano o navegador não recebe as teclas), ligar ou desligar a supressão de ruído (ligada por padrão, com o isolamento de voz do navegador onde existir) e os sons de quando alguém entra ou sai da sala ou do seu canal, e a trombeta de quando entra um aviso no topo.

Clicar em alguém abre o cartão da pessoa: volume da voz dela só para você (de 0 a 200%), as tags e, no seu cartão, a foto de perfil. A foto fica no navegador e é reenviada a cada entrada; a sala guarda pelo hash do conteúdo.

### Tags e avisos

Qualquer pessoa cria tags com nome e cor e põe em qualquer um, pelo cartão. As tags valem pelo nickname e ficam na sala.

O botão Aviso manda uma mensagem para o banner no topo da sala. Cada aviso fica 30 segundos, eles entram numa fila e cada nickname manda um a cada 10 minutos. O Durable Object passa a fila adiante com um alarme.

### Chat de texto

Toda sala tem o canal de texto `bate-papo` e um chat para cada canal de voz. Dá para colar, arrastar ou anexar imagens, GIFs e vídeos MP4 ou WebM de até 10 MB, e links do GIPHY ou de imagens aparecem como imagem. Fotos JPEG e PNG grandes são reduzidas no navegador antes do envio, e o JPEG perde os metadados (como o local da foto).

O histórico fica no SQLite do Durable Object da sala: as últimas 2000 mensagens de cada canal e até 300 MB de arquivos, que somem depois de 60 dias ou quando o espaço acaba (a mensagem fica, sem o arquivo). Quem escreveu pode apagar a própria mensagem.

## Como funciona

```
src/client   interface (Preact + shadcn/ui) e mídia
src/worker   salas (Durable Object) e chamadas ao SFU
src/shared   protocolo entre os dois
dev          SFU local de desenvolvimento
```

Quem transmite envia uma cópia só, e o SFU repassa para cada espectador sem recodificar. A sala guarda o estado nos próprios WebSockets: não há banco, e ela some quando esvazia. O id da sala é assinado pelo servidor, e é assim que ele sabe que a sala foi criada com a senha. Só `src/worker/sfu.ts` conhece a API da Cloudflare.

Os componentes do shadcn/ui (`src/client/components/ui`) rodam no Preact pela camada `preact/compat`, configurada no `vite.config.ts`. Neles, use `className`, não `class`. A janela de compartilhar é carregada só quando alguém a abre.

O que mantém o consumo baixo:

- **Codec por hardware quando existe.** O modo automático pergunta ao navegador qual codec a máquina codifica por hardware e, sem nenhum, usa H.264, o mais leve por software. O SFU da Cloudflare só aceita H.264 no perfil Constrained Baseline, e o Chrome no Mac só usa hardware no perfil High. Por isso, no Mac, quem transmite codifica por software.
- **Espera.** Sem espectadores, o envio cai para 1 fps em miniatura. Não para de vez porque o SFU descarta tracks que ficam 30 s sem pacotes.
- **Só o que está aberto.** Cada pessoa recebe apenas as telas que abriu. Com a aba escondida por 10 s, telas sem som são pausadas.
- **Versão leve sob demanda.** A segunda resolução só é codificada enquanto alguém a usa.
- **Captura já no tamanho certo.** A redução acontece na captura, antes do encoder.

## Licença

[MIT](LICENSE)
