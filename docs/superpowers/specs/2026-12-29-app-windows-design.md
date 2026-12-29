# App para Windows (etapa 1)

Data: 2026-12-29

## Por que

O grupo quer baixar o 3BMP no Windows. O app resolve o que o navegador não
resolve: o atalho do microfone funcionar com o jogo em foco, e a voz e os
timers não serem freados com a janela minimizada.

## Abordagem (escolhida pelo dono)

App "casca" em Electron que abre o site publicado. Login, chat, voz e
cargos são os mesmos; cada deploy do site atualiza o app sem lançar versão.

Descartado: empacotar o site dentro do app (quebraria cookie e a
verificação de origem, e exigiria versão nova a cada mudança).

## Etapa 1

- Janela que abre `https://3bmp.afonsoschleder.com` (ou `BMP_URL` em dev),
  uma instância só, posição e tamanho lembrados, links externos no navegador.
- Sem freio em segundo plano (`backgroundThrottling: false`).
- Permissões (microfone, captura, área de transferência, notificações) só
  para a origem do site.
- **Seletor de tela próprio** (o Electron não tem o do Chrome): telas e
  janelas com miniatura. Som: o do computador inteiro (`loopback`), com
  `restrictOwnAudio` pedido pelo site para não mandar de volta as vozes do
  canal (a confirmar no Windows).
- **Atalho global do microfone**: o atalho escolhido no site é registrado no
  sistema (`globalShortcut`) e funciona com o jogo em foco. A tecla deixa de
  chegar ao jogo.
- **Instalador** NSIS (`3BMP-Setup.exe`), sem assinatura no começo (aviso do
  SmartScreen na primeira instalação), feito pelo GitHub Actions ao criar
  uma tag `desktop-v*`, publicado no GitHub Releases.
- **Atualização automática** do app (casca) pelo `electron-updater`.
- O site mostra "Baixar para Windows" para quem está no Windows pelo
  navegador.

## Fora da etapa 1

Push-to-talk (segurar a tecla), som só de um programa, bandeja, iniciar com
o Windows, assinatura de código.

## Decisões minhas

- Código do app em `desktop/`, com `package.json` próprio, em JavaScript
  (CommonJS), sem etapa de build.
- Ponte com o site por `window.desktop` (preload com `contextBridge`):
  `version`, `setHotkey(accelerator|null) → boolean`, `onHotkey(cb)`.
- O site converte o atalho que já guarda (`{code, ctrl, alt, shift, meta}`)
  num acelerador do Electron; teclas sem equivalente ficam só dentro da janela.
