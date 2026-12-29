# Lista de membros à direita e centro com uma coisa por vez

Pedido: tirar "Copiar link" do rodapé; lista de todas as contas à direita com status, como no Discord; no centro, o chat aberto ou as telas.

## Decidido com o usuário

- Rodapé sem "Copiar link" (o botão da tela vazia continua).
- Direita: todas as contas. Conectados agrupados pelo cargo mais alto (`topRole`, o cargo criado primeiro), os demais em "Online"; desconectados em "Offline". Contagem em cada grupo. Foto com bolinha verde (online) ou cinza (offline), nome na cor do cargo, e embaixo "Compartilhando a tela", "Em <canal>" ou "Na sala". Clicar abre o cartão de sempre; o ícone de tela assiste.
- Esquerda: só canais (com quem está em cada canal de voz) e os controles de voz. "Na sala" e "Fora da sala" saíram.
- Centro: telas ou chat. Abrir um chat põe o chat no centro; abrir uma tela (de alguém ou a sua) volta para as telas. Com os dois, abas "Telas (n)" e o canal. As telas continuam tocando por trás do chat.
- Abaixo de `lg` a lista vira o botão "Membros" no rodapé, que abre uma janela.

## Chamadas minhas

- A lista é um `<ul>` só com os títulos dos grupos no meio: quem muda de grupo continua sendo a mesma linha e o cartão aberto não fecha.
- Offline não tem linha de status embaixo do nome (o título do grupo já diz).

## Telas de pé (monitor girado, 1080×1920)

- A coluna da direita só existe com tela deitada e larga (`lg:landscape`). Em tela de pé ou estreita, a lista de membros fica na coluna da esquerda, embaixo dos canais. Some o botão "Membros" do rodapé.
- Em tela de pé, até três telas compartilhadas ficam uma embaixo da outra; com quatro ou mais, duas por linha.

## Revisão: membros sempre à direita, com botão

O usuário não quis a lista na esquerda. Ela fica sempre à direita, em qualquer tela, e o botão "Membros" do rodapé esconde e mostra (guardado no navegador; começa aberta, menos no celular, onde abre por cima). As telas de pé continuam empilhadas.
