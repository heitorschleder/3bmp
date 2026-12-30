# Cassino 3BMP: mesa de blackjack

## Por quê

O pessoal fica junto na call do 3BMP. A ideia é ter um jogo para jogarem juntos ali mesmo, sem sair da sala nem da voz: divertido, com cara de jogo ("bem gamer") e com animações fluidas. A graça social vem das fichas e do ranking: quem está rico e quem é o **PASPALHO**.

## Objetivos

- Uma mesa de blackjack com cadeiras para jogadores e o dealer sendo sempre o software.
- Regras e pagamentos de cassino de verdade, com as apostas laterais 21+3 e Perfect Pairs. Cada jogador decide quanto aposta na mão principal e em cada lateral, a cada rodada.
- Fichas guardadas por conta, com empréstimo (dívida) e ranking do mais rico e do PASPALHO.
- Animações fluidas e leves: cartas voando em arco e girando em 3D, fichas empilhando, brilho, partículas e números rolando.

## Fora do escopo

- Dinheiro de verdade, compra de fichas e transferência de fichas entre pessoas.
- Ajustar as fichas de alguém na mão: nem o Admin faz isso.
- Um humano no papel de dealer.
- Outros jogos (pôquer, roleta). O módulo pode receber outros depois, mas nada é feito para eles agora.
- Várias mesas. É uma mesa só, como a sala é uma só.

## O que faria isso dar errado mesmo funcionando

- Derrubar o FPS do CS2 de quem joga e transmite ao mesmo tempo. A mesa não pode ser pesada para a placa de vídeo.
- Dar para trapacear: ver a próxima carta, ver a carta virada do dealer ou mexer no próprio saldo pelo console.
- Alguém parado travar a rodada de todo mundo.
- Deixar o site mais lento para quem nem abre a mesa.
- Perder fichas ou apostas se o servidor reiniciar no meio de uma rodada.

## Decidido com o usuário

- **Dealer:** sempre o software. Não existe cadeira de dealer para pessoas.
- **Fichas:** todo usuário começa com **1.000**. Quem quiser mais pede um **empréstimo** de 1.000 em 1.000. As fichas entram na hora e a dívida fica registrada. **Saldo = fichas − dívida**, que pode ficar negativo. Quem estiver com fichas pode **pagar a dívida**, também de 1.000 em 1.000.
- **Ranking por saldo:** o maior saldo é o **mais rico** e o menor é o **PASPALHO**. O ranking mostra quantos empréstimos cada um pediu.
- **Anúncio no banner da sala, com a trombeta,** quando muda quem é o top 1 ou quem é o PASPALHO.
- **Apostas laterais:** 21+3 e Perfect Pairs, opcionais. Cada jogador decide se entra e quanto aposta.
- **Visual:** caminho B, 3D por CSS + GSAP. Mesa em perspectiva, cartas com frente e verso girando em 3D de verdade, arco do sapato até a mão, fichas empilhando, brilho holográfico ao passar o mouse e partículas no blackjack. Sem WebGL.
- **Código:** módulo dentro do repositório 3bmp, sem repositório separado.
- **Poder novo "Gerenciar cassino"** (bit 256), dado por cargo como os outros. O Admin tem esse poder, como tem todos. Ele permite duas ações:
  - **Nova temporada:** zera todas as carteiras. Todos voltam a 1.000 fichas, sem dívida e sem empréstimos.
  - **Perdoar a dívida** de uma pessoa: a dívida vai a zero e as fichas continuam onde estão.
  - Ajustar fichas e levantar alguém da cadeira não entram.

## Abordagens consideradas

| | Como fica | Custo |
|---|---|---|
| A) Three.js + GSAP | 3D real: luz, câmera, sombras | Pesado para a placa de vídeo junto do CS2 e da transmissão; deixa o site maior; o mais trabalhoso |
| **B) CSS 3D + GSAP (escolhida)** | Giro 3D real das cartas, arcos, pilhas, brilho, partículas | Luz simulada e câmera fixa; leve, texto nítido, igual no app |
| C) PixiJS | 2D acelerado, ótimo em partículas | Sem profundidade nas cartas; cara de jogo de celular |

A lógica fica toda no servidor. Por isso dá para trocar só o desenho por Three.js no futuro sem mexer nas regras.

## Regras da mesa (chamadas minhas, valores de cassino comuns)

- **Sapato:** 6 baralhos, embaralhados no servidor com `crypto.getRandomValues` (Fisher–Yates). O carta de corte fica em ~75%: ao passar dela, o sapato é reembaralhado no fim da rodada, com um aviso na mesa.
- **Dealer:** para em todo 17, inclusive o 17 mole (S17). Tem carta virada. Com Ás ou 10 à mostra, o dealer confere se tem blackjack antes da vez dos jogadores (*peek*).
- **Blackjack** paga 3:2. Vitória paga 1:1. Empate devolve a aposta.
- **Dobrar:** em quaisquer duas cartas, inclusive depois de dividir. Recebe só uma carta.
- **Dividir:** pares de mesmo valor (10/J/Q/K contam como iguais), até 4 mãos. Ases divididos recebem uma carta cada, e um Ás com 10 depois de dividir vale 21, não blackjack.
- **Seguro:** oferecido quando o dealer mostra Ás. Custa até metade da aposta e paga 2:1.
- **Sem surrender.** Fica mais simples, e o grupo pode pedir depois.
- **Limites:** aposta principal de 10 a 500. Cada lateral de 0 a 100. Fichas em valores de 5, 25, 100 e 500.
- **21+3** (as duas cartas do jogador mais a carta aberta do dealer):

  | Mão | Paga |
  |---|---|
  | Trinca do mesmo naipe | 100:1 |
  | Sequência do mesmo naipe | 40:1 |
  | Trinca | 30:1 |
  | Sequência | 10:1 |
  | Mesmo naipe | 5:1 |

  O Ás vale tanto na ponta baixa quanto na alta da sequência (A-2-3 e Q-K-A).
- **Perfect Pairs** (as duas primeiras cartas do jogador):

  | Mão | Paga |
  |---|---|
  | Par perfeito (mesma carta e naipe) | 25:1 |
  | Par da mesma cor | 12:1 |
  | Par misto | 6:1 |

- **Quando as laterais são pagas:** logo depois da distribuição, antes das decisões, com animação própria.

## Como funciona

### A mesa na sala

- No painel da esquerda, abaixo da Prisão, aparece o lugar **Cassino** com o número de jogadores sentados.
- Clicar abre a mesa no centro como uma terceira aba, ao lado de Telas e Chat. A voz e as telas continuam funcionando normalmente.
- **7 cadeiras.** Qualquer um que abre a mesa assiste. Para jogar, clica numa cadeira livre.
- **Quem está na Prisão** assiste, mas não senta. Quem é preso sentado termina a mão e depois é levantado. *(Chamada minha.)*

### Rodada

Uma máquina de estados no servidor: `esperando → apostas → distribuição → laterais → seguro → vez dos jogadores → dealer → pagamento → esperando`.

- **Apostas (15 s):** a rodada começa quando alguém sentado aposta. Os outros têm 15 s para apostar. Quem não aposta fica de fora desta rodada.
- **Botão "repetir aposta":** usa os mesmos valores da rodada anterior.
- **Vez de cada mão:** 20 s, com uma barra de tempo visível. Se o tempo acabar, a mão para (*stand*).
- **Duas vezes seguidas sem agir:** a pessoa é levantada da cadeira, sem perder fichas além da aposta em jogo.
- **Ordem das mãos:** da cadeira 1 à 7. As mãos divididas jogam em sequência.
- **Pagamento:** o dealer revela a carta virada, compra até parar e as fichas voam para quem ganhou ou para a banca. Depois a mesa espera a próxima aposta, que dispara de novo os 15 s.

### Fichas e banca

- **Débito e crédito:** a aposta sai das fichas na hora em que é feita. Prêmios entram no pagamento.
- **Uma transação por operação:** cada débito ou crédito é uma única instrução SQL que nunca deixa as fichas negativas. Se faltarem fichas, a aposta é recusada com "Fichas insuficientes. Peça um empréstimo".
- **Empréstimo e pagamento:** podem ser feitos a qualquer momento, fora das apostas que já estão em jogo. Ficam num painel **Banca** na mesa: fichas, dívida, saldo e os botões "Pedir 1.000" e "Pagar 1.000".
- **Ranking** (botão **Ranking** na mesa):
  - todas as contas por saldo, com coroa no topo e o selo **PASPALHO** no último;
  - mostra fichas, dívida, número de empréstimos e o maior prêmio numa mão;
  - contas que nunca jogaram ficam com 1.000 de saldo e aparecem no ranking normalmente. *(Chamada minha.)*
- **Anúncio:** ao fim de cada rodada, se o top 1 ou o PASPALHO mudou, o servidor posta no banner, com trombeta, como um aviso do próprio 3BMP e não de uma pessoa. Exemplos: "👑 Beto é o mais rico do 3BMP (4.350 fichas)" e "🤡 Caio é o novo PASPALHO (−3.000)".

### Títulos e empates *(chamada minha)*

- Só existe "mais rico" quando uma pessoa está sozinha no maior saldo. O mesmo vale para o PASPALHO, sozinho no menor saldo.
- No lançamento todos têm 1.000, então ninguém tem título ainda.
- **Empate:** o título fica com quem já o tinha. Se ninguém tinha, continua sem dono.
- **Todos com o mesmo saldo:** ninguém tem título, nem quem já tinha. Uma pessoa não pode ser ao mesmo tempo o mais rico e o PASPALHO.
- **Anúncio:** só sai quando o dono do título realmente muda. É conferido ao fim de cada rodada, de cada empréstimo e pagamento, de cada perdão e de cada nova temporada.
- **Fila de avisos:** o anúncio entra na mesma fila do banner, mas como aviso do sistema. Não conta no limite de tempo entre avisos de ninguém.

### Gerenciar cassino

- **Onde fica:** um botão **Nova temporada** no Ranking, com confirmação. No ranking, ao lado de quem está devendo, aparece **Perdoar dívida**, também com confirmação. Os dois só aparecem para quem tem o poder.
- **Quando vale a nova temporada:** se houver uma rodada em andamento, vale ao fim dela. As apostas em jogo são pagas normalmente e só depois tudo é zerado.
- **Hall da fama:** antes de zerar, o servidor guarda o campeão e o PASPALHO da temporada que acabou, com saldo e data. O Ranking mostra uma aba **Temporadas** com esse histórico.
- **As carteiras pertencem a uma temporada.** As tabelas têm o número da temporada, para que zerar seja abrir uma temporada nova, e não apagar dados.
- **Anúncios no banner, com trombeta:**
  - "🏁 Nova temporada do Cassino! Campeão: Beto (8.200). PASPALHO: Caio (−6.000). Todo mundo volta a 1.000.";
  - "🙏 Ana perdoou a dívida de Caio (3.000)".
- **Migração:** a tag Admin guarda os poderes no banco com o valor 255. Ela precisa passar a valer o novo total (511), e `ALL_POWERS` também.

### Contra trapaça

- O servidor é a fonte da verdade: o cliente só pede ações e o servidor valida a vez, o valor e o saldo.
- **O que o cliente recebe:**
  - a carta virada do dealer só chega na revelação;
  - a ordem do sapato nunca sai do servidor;
  - cada jogador recebe o mesmo estado público, porque no blackjack todas as cartas dos jogadores ficam abertas.

### Servidor e persistência

- **Persistência:** o objeto durável da sala usa WebSockets que hibernam, então a memória pode sumir entre mensagens. O estado da mesa (sapato, mãos, apostas, fase, prazos) é gravado no SQLite a cada transição e recarregado ao acordar.
- **Prazos:** os 15 s e 20 s usam o mesmo `alarm()` que já existe, combinando o próximo prazo da mesa com os outros prazos da sala.
- **Se o servidor reiniciar no meio de uma rodada:** a rodada continua de onde estava. As apostas já debitadas nunca se perdem.
- **Organização do código:**
  - `src/shared/blackjack.ts`: tipos, valor da mão e pagamentos das laterais, funções puras usadas pelo servidor e pela tela;
  - `src/worker/casino/`: a mesa, com a máquina de estados, o sapato e o armazenamento das fichas;
  - `src/client/casino/`: a tela, carregada só quando alguém abre a mesa (`import()` dinâmico), junto com o GSAP.

### Visual e animação

- **Tecnologia:** GSAP, que hoje é gratuito inclusive para os plugins, com CSS 3D. Anima só `transform` e `opacity`. Pausa tudo quando a aba fica escondida e respeita `prefers-reduced-motion`, trocando por fades curtos.
- **Cartas:**
  - desenho próprio em SVG, gerado em código: índices grandes e legíveis e figuras simples e originais, sem copiar baralhos de terceiros;
  - verso com o brasão do 3BMP;
  - giro de frente e verso com `backface-visibility`.
- **Momentos com animação:**
  - a carta sai do sapato num arco até a mão;
  - a carta virada do dealer gira ao ser revelada;
  - as fichas empilham ao apostar e deslizam para o vencedor ou para a banca;
  - o número de fichas rola como um contador;
  - partículas e brilho no blackjack;
  - um tremor leve no estouro (*bust*);
  - brilho holográfico na carta ao passar o mouse;
  - uma sequência de vitórias aparece na cadeira ("3 seguidas 🔥").
- **Sons curtos:** carta, ficha, blackjack e estouro. Usam o mesmo desligar sons que já existe.
- **Responsivo:** a mesa se adapta, e no celular as cadeiras viram uma fileira rolável.

## Testes

- **Unitários (vitest):**
  - valor de mão (Ás mole e duro);
  - todos os pagamentos de 21+3 e Perfect Pairs;
  - regras do dealer (S17, *peek*);
  - divisão, dobra e seguro;
  - débito e crédito sem saldo negativo de fichas;
  - empréstimo e pagamento;
  - ordem do ranking;
  - recarregar o estado salvo no meio da rodada;
  - títulos com empate (ninguém no lançamento, o dono atual fica);
  - nova temporada (pedida no meio da rodada vale ao fim, e o hall da fama fica certo);
  - perdoar dívida exige o poder.
- **e2e:** dois jogadores sentam, apostam com laterais, jogam e recebem. O sapato é viciado só no modo de teste, por uma variável que só existe em desenvolvimento, para tornar o resultado previsível. O ranking e o anúncio no banner também são cobertos.

## Fica para quem construir

- Layout exato da mesa, paleta e tipografia, dentro do visual do 3BMP. A frontend-design guia isso.
- Formato exato das mensagens do protocolo e das tabelas SQL.
- Como dividir a máquina de estados em arquivos.
