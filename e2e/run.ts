/**
 * Teste ponta a ponta: sobe o projeto com o SFU local e coloca três navegadores
 * de verdade na mesma sala. Precisa do Google Chrome instalado.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";

const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// Com E2E_SFU=cloudflare o vídeo passa pela Cloudflare de verdade (precisa do .dev.vars).
const cloud = process.env.E2E_SFU === "cloudflare";
const password = cloud ? crypto.randomUUID() : "3bmp";
process.env.E2E_ROOM_PASSWORD = password;
process.env.ADMIN_USERNAME = "ana";
process.env.E2E_FRESH = "1";
// Sapato viciado da primeira rodada do Cassino (Ana na cadeira 1, Beto na 2), na ordem de saída:
// Ana 10♥, Beto 10♣, dealer 9♣, Ana 10♥ (par perfeito, 20), Beto 6♦ (16), dealer 7♦ virada,
// Beto pede K♠ e estoura, o dealer compra 2♠ e para em 18. Acabou o sapato: o próximo é o mesmo
// viciado, com as mesmas 8 cartas na mesma ordem (a mesa ainda mostra "Baralho novo embaralhado").
process.env.CASINO_SHOE = "10♥,10♣,9♣,10♥,6♦,7♦,K♠,2♠";
// Prazo da vez encurtado, para o teste de quem não age. Folga de sobra para as jogadas da primeira rodada.
process.env.CASINO_TURN_MS = "8000";
const secret = (nick: string) => `senha-de-${nick.toLowerCase()}`;
// Portas próprias, para o teste rodar mesmo com o `npm run dev` aberto.
process.env.SFU_PORT = "8791";
const server = await createServer({ mode: cloud ? "development" : "offline", server: { port: 5397, strictPort: true }, logLevel: "warn" });
await server.listen();
const base = "http://localhost:5397";
const browser = await chromium.launch({
  channel: "chrome",
  args: [
    "--auto-select-tab-capture-source-by-title=FONTE", "--autoplay-policy=no-user-gesture-required",
    // Microfone falso (um bipe por segundo) para testar o som vindo de uma entrada de áudio.
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
  ],
});
const problems: string[] = [];

/** Abre o site num navegador novo (sem login) com os ganchos de teste. */
async function open(nick: string, url = base): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => problems.push(`${nick}: ${e.message}`));
  // Guarda sockets e conexões para o teste poder inspecionar e derrubar.
  await page.addInitScript(() => {
    const w = window as any;
    w.sockets = [];
    w.pcs = [];
    w.meterEvery = 2000;
    w.chimes = [];
    w.casinoSounds = [];
    // O microfone falso é um tom contínuo, que a supressão com IA apaga como ruído: os testes de voz usam a do navegador.
    if (!localStorage.getItem("noiseMode")) localStorage.setItem("noiseMode", "browser");
    // Microfone da voz: um tom contínuo, para "falar" sempre que não estiver mutado.
    const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const audio = c?.audio as MediaTrackConstraints | boolean | undefined;
      if (!audio || c?.video || (typeof audio === "object" && (audio.deviceId as ConstrainDOMStringParameters)?.exact)) return gum(c);
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      osc.frequency.value = 330;
      osc.connect(dest);
      osc.start();
      void ctx.resume();
      return dest.stream;
    };
    // O Chrome automatizado entrega o som da guia mudo: um tom no lugar dele permite medir o volume.
    const gdm = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia = async (c) => {
      const stream = await gdm(c);
      if (!stream.getAudioTracks().length) return stream;
      const ctx = new AudioContext();
      const tone = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      osc.connect(tone);
      osc.start();
      void ctx.resume();
      return new MediaStream([...stream.getVideoTracks(), ...tone.stream.getAudioTracks()]);
    };
    w.WebSocket = class extends WebSocket { constructor(u: string | URL) { super(u); w.sockets.push(this); } };
    w.RTCPeerConnection = class extends RTCPeerConnection { constructor(c?: RTCConfiguration) { super(c); w.pcs.push(this); } };
  });
  await page.goto(url);
  return page;
}

/** A lista de membros à direita; `online` são as linhas de quem está conectado. */
const members = (page: Page) => page.getByRole("complementary", { name: "Membros" });
const online = (page: Page) => members(page).locator('li[data-status="online"]');
const inRoom = (page: Page, nick: string) => online(page).filter({ hasText: `${nick} (você)` }).waitFor();

/** Cria a conta com o código de convite e entra na sala. A primeira tenta antes um código errado. */
async function person(nick: string, url = base, wrongFirst = false): Promise<Page> {
  const page = await open(nick, url);
  await page.getByRole("tab", { name: "Criar conta" }).click();
  await page.getByLabel("Usuário").fill(nick.toLowerCase());
  await page.getByLabel("Apelido").fill(nick);
  await page.getByLabel("Senha", { exact: true }).fill(secret(nick));
  const invite = page.getByLabel("Código de convite");
  const submit = page.locator("form").getByRole("button", { name: "Criar conta e entrar" });
  if (wrongFirst) {
    await invite.fill("errado");
    await submit.click();
    await page.getByText("Código de convite incorreto").waitFor();
    if (shots) await page.screenshot({ path: `${shots}/1-entrada.png` });
  }
  await invite.fill(password);
  await submit.click();
  await inRoom(page, nick);
  return page;
}

/** Entra com usuário e senha numa página que está na tela de login. */
async function signIn(page: Page, nick: string, pass = secret(nick)) {
  await page.getByLabel("Usuário").fill(nick.toLowerCase());
  await page.getByLabel("Senha", { exact: true }).fill(pass);
  await page.locator("form").getByRole("button", { name: "Entrar" }).click();
  await inRoom(page, nick);
}

async function until<T>(what: string, read: () => Promise<T>, ok: (v: T) => boolean, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let v = await read();
  while (!ok(v)) {
    if (Date.now() > end) assert.fail(`${what}: último valor ${JSON.stringify(v)}`);
    await new Promise((r) => setTimeout(r, 250));
    v = await read();
  }
  console.log(`  ok  ${what}`, JSON.stringify(v));
  return v;
}

const video = (page: Page) =>
  page.evaluate(() => {
    const v = document.querySelector("video");
    return { width: v?.videoWidth ?? 0, frames: v?.getVideoPlaybackQuality().totalVideoFrames ?? 0 };
  });

const sent = (page: Page) =>
  page.evaluate(async () => {
    const pc = (window as any).pcs.filter((p: RTCPeerConnection) => p.connectionState === "connected").at(-1);
    const rows = pc ? [...(await pc.getStats()).values()] : [];
    return rows
      .filter((r: any) => r.type === "outbound-rtp" && r.kind === "video")
      .map((r: any) => ({
        rid: r.rid, active: r.active, fps: r.framesPerSecond ?? 0, width: r.frameWidth ?? 0,
        engine: r.encoderImplementation, hw: r.powerEfficientEncoder,
        codec: rows.find((c: any) => c.id === r.codecId)?.mimeType,
      }));
  });

const playing = async (what: string, page: Page, min = 0) => {
  let start = await until(`${what}: imagem chegou`, () => video(page), (v) => v.width > min);
  await until(`${what}: imagem anda`, () => video(page), (v) => {
    if (v.frames < start.frames) start = v; // a conexão trocou: conta de novo
    return v.width > min && v.frames > start.frames + 10;
  });
};
const connections = (page: Page) => page.evaluate(() => (window as any).pcs.length as number);

try {
  const source = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await source.setContent(`<title>FONTE</title><body style="margin:0;background:#234;color:#fff;font:80px monospace">
    <p id=t></p><div id=b style="width:200px;height:200px;background:#fc3;position:absolute"></div>
    <script>let n=0;(function f(){n++;t.textContent="quadro "+n;b.style.left=n*5%1000+"px";requestAnimationFrame(f)})()</script>`);

  console.log("Entrada");
  const ana = await person("Ana", base, true);
  if (shots) await ana.screenshot({ path: `${shots}/2-vazia.png` });
  const beto = await person("Beto");
  const caio = await person("Caio");
  await until("três pessoas na sala", () => online(ana).count(), (n) => n === 3);
  const chimes = (page: Page) => page.evaluate(() => (window as any).chimes as string[]);
  // Ficar online ou offline não toca som; só entrar e sair do canal de voz.
  await ana.waitForTimeout(500);
  assert.deepEqual(await chimes(ana), [], "ninguém ouve som quando alguém entra na sala");
  assert.deepEqual(await chimes(caio), [], "quem acabou de entrar não ouve som");

  console.log("Transmissão");
  const share = async (light: boolean) => {
    await ana.getByRole("button", { name: "Compartilhar tela" }).click();
    await ana.getByRole("button", { name: "Avançado" }).click();
    await ana.getByLabel("Oferecer versão leve").setChecked(light);
    await ana.getByLabel("Enviar o som").setChecked(light);
    if (shots && !light) await ana.screenshot({ path: `${shots}/3-dialogo.png` });
    await ana.getByRole("button", { name: "Escolher tela" }).click();
    await ana.getByText("Você está compartilhando").waitFor({ timeout: 20_000 });
  };
  await share(false);
  await beto.getByRole("button", { name: "Assistir", exact: true }).waitFor();
  const offered = await ana.evaluate(() => {
    const pc = (window as any).pcs.at(-1) as RTCPeerConnection;
    const fmtp = (sdp = "") => sdp.split("\r\n").filter((l) => /^a=(rtpmap|fmtp):\d+ (H264|profile|level-asym)/i.test(l) || /^a=rtpmap:\d+ (H264|VP9|AV1|VP8)/.test(l));
    return { oferta: fmtp(pc.localDescription?.sdp).slice(0, 8), resposta: fmtp(pc.remoteDescription?.sdp) };
  });
  console.log("      codecs:", JSON.stringify(offered, null, 1));
  await until("sem espectadores, o encoder fica em espera", () => sent(ana), (s) => s[0]!.width > 0 && s[0]!.fps <= 2 && s[0]!.width < 400);
  if (shots) await ana.screenshot({ path: `${shots}/4-transmitindo.png` });

  const clicked = Date.now();
  await beto.getByRole("button", { name: "Assistir", exact: true }).click();
  await until("imagem cheia para Beto", () => video(beto), (v) => v.width > 600);
  console.log(`      do clique à imagem cheia: ${Date.now() - clicked} ms`);
  await playing("Beto", beto, 600);
  await until("com espectador, volta à qualidade cheia", () => sent(ana), (s) => s[0]!.fps >= 10 && s[0]!.width > 600);
  await ana.getByText("Assistindo agora: Beto").waitFor();
  // Caio abre pelo ícone de tela ao lado do nome de Ana, na lista da sala.
  await members(caio).getByRole("button", { name: "Assistir a tela de Ana" }).click();
  await members(caio).getByRole("button", { name: "Fechar a tela de Ana" }).waitFor();
  console.log("  ok  ícone de tela na lista abre a tela de Ana");
  // O centro mostra uma coisa por vez: abrir o chat troca as telas por ele, e a aba Telas volta.
  await caio.getByRole("complementary", { name: "Canais" }).getByRole("button", { name: /^bate-papo/ }).click();
  await caio.getByLabel("Mensagem para bate-papo").waitFor();
  assert.equal(await caio.locator("main").isVisible(), false, "com o chat no centro, as telas ficam escondidas");
  await caio.getByRole("tab", { name: /Telas/ }).click();
  await caio.locator("main").waitFor();
  assert.equal(await caio.getByLabel("Mensagem para bate-papo").count(), 0);
  await caio.getByRole("tab", { name: /bate-papo/ }).click();
  await caio.getByRole("button", { name: "Fechar o chat" }).click();
  await caio.locator("main").waitFor();
  assert.equal(await caio.getByRole("tab").count(), 0, "sem chat aberto, sem abas");
  assert.equal(await caio.getByRole("button", { name: "Copiar link" }).count(), 0, "sem Copiar link no rodapé");
  console.log("  ok  centro alterna entre telas e chat");
  await caio.getByRole("button", { name: "Membros" }).click();
  await members(caio).waitFor({ state: "detached" });
  await caio.getByRole("button", { name: "Membros" }).click();
  await online(caio).first().waitFor();
  console.log("  ok  botão Membros esconde e mostra a lista");
  await playing("Caio", caio, 600);
  if (shots) {
    await beto.getByRole("button", { name: "Estatísticas" }).click();
    await beto.waitForTimeout(4500);
    await beto.locator(".tile").hover();
    await beto.screenshot({ path: `${shots}/5-assistindo.png` });
  }

  console.log("Reconexão");
  const drop = (p: Page) => p.evaluate(() => (window as any).sockets.at(-1).close());
  const before = await connections(beto);
  await drop(beto);
  await beto.getByText("Reconectando").waitFor();
  await until("Beto abre uma conexão nova", () => connections(beto), (n) => n > before);
  await playing("Beto após cair", beto, 600);
  await drop(ana);
  await ana.getByText("Reconectando").waitFor();
  await ana.getByText("Você está compartilhando").waitFor();
  await until("Caio reabre sozinho", () => connections(caio), (n) => n >= 2);
  await playing("Caio após Ana cair", caio, 600);
  await until("ninguém duplicado", () => online(ana).count(), (n) => n === 3);

  console.log("Encerramento");
  await beto.getByRole("button", { name: "Fechar", exact: true }).click();
  await caio.getByRole("button", { name: "Fechar", exact: true }).click();
  await until("volta para a espera quando todos fecham", () => sent(ana), (s) => s[0]!.fps <= 2 && s[0]!.width < 400);
  await ana.getByRole("button", { name: "Parar de compartilhar" }).click();
  await beto.getByText("Ninguém está compartilhando").waitFor();

  console.log("Versão leve e som");
  await share(true);
  await beto.getByRole("button", { name: "Assistir", exact: true }).click();
  await playing("Beto", beto, 600);
  await beto.getByRole("button", { name: "Silenciar" }).waitFor({ state: "attached" });
  const usage = () => fetch(`${base}/api/usage`).then((r) => r.json() as Promise<{ used: number; limit: number }>);
  const usedBefore = (await usage()).used;
  await until("tráfego do mês soma o que Beto recebe", usage, (u) => u.used > usedBefore + 100_000 && u.limit === 900e9);
  await until("som chega para Beto", () => beto.evaluate(async () => {
    const rows = [...(await (window as any).pcs.at(-1).getStats()).values()];
    const r = rows.find((x: any) => x.type === "inbound-rtp" && x.kind === "audio");
    return { packets: r?.packetsReceived ?? 0, fmtp: rows.find((c: any) => c.id === r?.codecId)?.sdpFmtpLine ?? "" };
  }), (a) => a.packets > 20 && a.fmtp.includes("stereo=1"));
  const level = () => beto.evaluate(async () => {
    const rows = [...(await (window as any).pcs.at(-1).getStats()).values()];
    return rows.find((x: any) => x.type === "inbound-rtp" && x.kind === "audio")?.audioLevel ?? 0;
  });
  await until("Beto ouve o som da tela", level, (l) => l > 0.05);
  await ana.getByLabel("Volume da transmissão").fill("0");
  await until("volume da transmissão em zero silencia para todos", level, (l) => l < 0.01);
  await ana.getByLabel("Volume da transmissão").fill("1");
  await until("e volta ao subir", level, (l) => l > 0.05);
  if (shots) {
    await ana.getByLabel("Volume da transmissão").fill("0.7");
    await ana.screenshot({ path: `${shots}/6-volume-envio.png` });
    await beto.locator(".tile").hover();
    await beto.screenshot({ path: `${shots}/7-volume-tela.png` });
    await ana.getByLabel("Volume da transmissão").fill("1");
  }
  const volume = beto.getByLabel("Volume de Ana");
  await volume.fill("0.3");
  await until("volume aplicado ao vídeo", () => beto.evaluate(() => document.querySelector("video")!.volume), (v) => Math.abs(v - 0.3) < 0.01);
  await volume.fill("0");
  await beto.getByRole("button", { name: "Ativar som" }).click();
  await until("ativar som volta ao último volume", () => beto.evaluate(() => {
    const v = document.querySelector("video")!;
    return { volume: v.volume, muted: v.muted };
  }), (v) => !v.muted && Math.abs(v.volume - 0.3) < 0.01);
  const layer = (s: Awaited<ReturnType<typeof sent>>, rid: string) => s.find((x) => x.rid === rid);
  await until("versão leve não é codificada à toa", () => sent(ana), (s) => layer(s, "h")?.active === false);

  // Foco: Caio também compartilha; Beto assiste as duas e põe a de Caio em foco.
  await caio.getByRole("button", { name: "Compartilhar tela" }).click();
  await caio.getByRole("button", { name: "Escolher tela" }).click();
  await caio.getByText("Você está compartilhando").waitFor({ timeout: 20_000 });
  await beto.getByRole("complementary", { name: "Membros" }).getByRole("button", { name: "Assistir a tela de Caio" }).click();
  await beto.getByRole("button", { name: "Pôr a tela de Caio em foco" }).click();
  await beto.getByRole("button", { name: "Sair do foco" }).waitFor({ state: "attached" });
  assert.equal(await beto.getByRole("region", { name: "Tela de Ana" }).getByRole("button", { name: "Tela cheia" }).count(), 0,
    "a de Ana vira miniatura");
  await until("miniatura de Ana passa para a versão leve", () => sent(ana), (s) => layer(s, "h")?.active === true);
  if (shots) await beto.screenshot({ path: `${shots}/7b-foco.png` });
  // Clicar na miniatura troca o foco; Sair do foco volta a dividir, e Ana volta à versão cheia.
  await beto.getByRole("region", { name: "Tela de Ana" }).locator("video").click();
  await beto.getByRole("button", { name: "Pôr a tela de Caio em foco" }).waitFor({ state: "attached" });
  await beto.getByRole("button", { name: "Sair do foco" }).click();
  await until("sem foco, Ana volta à versão cheia", () => sent(ana), (s) => layer(s, "h")?.active === false);
  console.log("  ok  foco numa tela: as outras viram miniatura na versão leve, e tudo volta ao sair");
  await caio.getByRole("button", { name: "Parar de compartilhar" }).click();
  await beto.getByRole("region", { name: "Tela de Caio" }).waitFor({ state: "detached" });
  await beto.getByRole("button", { name: "Versão leve" }).click();
  await until("versão leve ligada", () => sent(ana), (s) => layer(s, "h")?.active === true && layer(s, "h")!.fps > 5);
  await until("Beto recebe metade da resolução", () => video(beto), (v) => v.width > 400 && v.width <= 960);

  console.log("Som de uma entrada de áudio");
  await ana.getByRole("button", { name: "Parar de compartilhar" }).click();
  await beto.getByText("Ninguém está compartilhando").waitFor();
  await ana.getByRole("button", { name: "Compartilhar tela" }).click();
  await ana.getByLabel("Enviar o som").setChecked(true);
  const picker = ana.getByLabel("De onde vem o som");
  // Com permissão já dada (o microfone falso dá na hora), a lista aparece sem o botão.
  await until("entradas carregadas ou botão de permissão", async () =>
    (await picker.locator("option").count()) > 1 || await ana.getByRole("button", { name: "Usar uma entrada de áudio" }).isVisible(), (v) => v);
  const allow = ana.getByRole("button", { name: "Usar uma entrada de áudio" });
  if (await allow.isVisible()) await allow.click();
  await until("entradas listadas", () => picker.locator("option").count(), (n) => n > 1);
  await picker.selectOption({ label: "Fake Audio Input 1: microfone, envia a sua voz" });
  await ana.getByRole("button", { name: "Escolher tela" }).click();
  await ana.getByText("Você está compartilhando").waitFor({ timeout: 20_000 });
  await beto.getByRole("button", { name: "Assistir", exact: true }).click();
  await playing("Beto", beto);
  let loudest = 0;
  await until("Beto ouve o som da entrada", async () => (loudest = Math.max(loudest, await level())), (l) => l > 0.05);

  console.log("Canais de voz");
  await ana.getByRole("button", { name: "Parar de compartilhar" }).click();
  await beto.getByText("Ninguém está compartilhando").waitFor();
  const inChannel = (page: Page, channel: string) =>
    page.evaluate((c) => [...document.querySelectorAll(`[aria-label="Em ${c}"] > li`)].map((li) => li.textContent ?? ""), channel);
  const hearing = (page: Page) => page.evaluate(async () => {
    const out: number[] = [];
    for (const pc of (window as any).pcs as RTCPeerConnection[]) {
      if (pc.connectionState !== "connected") continue;
      for (const r of (await pc.getStats()).values() as any) {
        if (r.type === "inbound-rtp" && r.kind === "audio") out.push(r.audioLevel ?? 0);
      }
    }
    return out;
  });
  await ana.getByRole("button", { name: /^Geral/ }).click();
  const heardBefore = (await chimes(ana)).length;
  await beto.getByRole("button", { name: /^Geral/ }).click();
  await caio.getByRole("button", { name: "Partida", exact: true }).click();
  await ana.getByText("Conectado em Geral").waitFor();
  await caio.getByText("Conectado em Partida").waitFor();
  await until("Beto vê Ana e ele em Geral, e Caio em Partida", async () => ({
    geral: await inChannel(beto, "Geral"), partida: await inChannel(beto, "Partida"),
  }), (v) => v.geral.length === 2 && v.partida.length === 1 && v.partida[0]!.includes("Caio"));
  await until("Ana ouve o som de Beto entrando no canal", () => chimes(ana), (c) => c.length > heardBefore && c.at(-1) === "join");
  await until("Beto ouve Ana", () => hearing(beto), (l) => l.length === 1 && l[0]! > 0.05);
  await until("Beto vê Ana falando", () => inChannel(beto, "Geral"), (l) => l.some((t) => t.includes("Ana") && t.includes("falando")));
  if (shots) {
    await beto.screenshot({ path: `${shots}/8-voz.png` });
    await beto.setViewportSize({ width: 390, height: 800 });
    await beto.screenshot({ path: `${shots}/9-voz-celular.png` });
    await beto.setViewportSize({ width: 1280, height: 800 });
  }
  await until("Caio, em outro canal, não ouve ninguém", () => hearing(caio), (l) => l.length === 0);

  // Atalho do microfone: F8.
  await ana.getByRole("button", { name: "Configurações de voz" }).click();
  await ana.getByRole("button", { name: "Definir" }).click();
  await ana.keyboard.press("F8");
  await ana.getByText("F8", { exact: true }).waitFor();
  // Supressão com IA: o tom contínuo do microfone falso é ruído para ela, então some para Beto. Prova que o filtro está no caminho.
  const noise = ana.getByLabel("Supressão de ruído");
  const plain = (await hearing(beto))[0]!;
  await noise.selectOption("gtcrn");
  await until("GTCRN apaga o tom contínuo para Beto", () => hearing(beto), (l) => l.length === 1 && l[0]! < plain / 4);
  // O RNNoise deixa um tom puro passar (parece voz para ele): aqui só se confere que a voz segue chegando.
  await noise.selectOption("rnnoise");
  await until("com RNNoise a voz continua chegando", () => hearing(beto), (l) => l.length === 1 && l[0]! > 0.01);
  assert.equal(await ana.getByText("Não deu para ligar a supressão").count(), 0);
  await ana.getByLabel("Ouvir minha voz para testar (use fone)").check();
  await noise.selectOption("browser");
  await until("só com a do navegador, Beto volta a ouvir o tom", () => hearing(beto), (l) => l.length === 1 && l[0]! > plain / 2);
  assert.equal(await ana.evaluate(() => localStorage.getItem("noiseMode")), "browser");
  await ana.getByLabel("Ouvir minha voz para testar (use fone)").uncheck();
  console.log("  ok  supressão com IA (RNNoise e GTCRN) entra e sai sem derrubar a voz", plain);
  await ana.keyboard.press("Escape");
  const betoHeard = (await chimes(beto)).length;
  await ana.keyboard.press("F8");
  await ana.getByRole("button", { name: "Ligar microfone" }).waitFor();
  console.log("  ok  F8 desliga o microfone");
  assert.equal((await chimes(ana)).at(-1), "mute", "Ana ouve o clique de mutar");
  // O botão também toca o clique (desmutar e mutar de novo).
  await ana.getByRole("button", { name: "Ligar microfone" }).click();
  await until("Ana ouve o clique de desmutar", () => chimes(ana), (c) => c.at(-1) === "unmute");
  await ana.getByRole("button", { name: "Desligar microfone" }).click();
  await until("e o de mutar pelo botão", () => chimes(ana), (c) => c.at(-1) === "mute");
  assert.equal((await chimes(beto)).length, betoHeard, "o clique de mutar é só de quem mutou");
  await until("microfone desligado silencia Ana", () => hearing(beto), (l) => l.length === 1 && l[0]! < 0.01);
  await beto.locator('[aria-label="Em Geral"] [aria-label="microfone desligado"]').waitFor();
  console.log("  ok  Beto vê o ícone de microfone desligado de Ana");

  // Volume da voz de Ana, só para Beto, pelo cartão dela.
  await beto.locator('[aria-label="Em Geral"]').getByRole("button", { name: /Ana/ }).click();
  const card = beto.getByRole("dialog", { name: "Cartão de Ana" });
  await card.getByRole("slider", { name: "Volume da voz de Ana" }).fill("1.5");
  await card.getByText("150%").waitFor();
  if (shots) await beto.screenshot({ path: `${shots}/14-cartao.png` });
  await until("volume acima de 100% fica salvo pela conta de Ana", () => beto.evaluate(() =>
    Object.keys(localStorage).filter((k) => k.startsWith("voiceVolume:")).map((k) => localStorage.getItem(k))), (v) => v.length === 1 && v[0] === "1.5");
  await card.getByRole("button", { name: "Silenciar Ana só para mim" }).click();
  await card.getByText("0%", { exact: true }).first().waitFor();
  await card.getByRole("button", { name: "Voltar a ouvir Ana" }).click();
  await card.getByText("150%").waitFor();
  await card.getByRole("button", { name: "100%" }).click();
  await card.getByText("100%", { exact: true }).first().waitFor();
  console.log("  ok  cartão de Ana: volume a 150%, silenciar, voltar e 100%");
  await beto.keyboard.press("Escape");

  await beto.getByRole("button", { name: "Parar de ouvir" }).click();
  await until("parar de ouvir fecha as conexões de voz", () => hearing(beto), (l) => l.length === 0);
  await beto.getByRole("button", { name: "Voltar a ouvir" }).click();
  await until("e voltar a ouvir reabre", () => hearing(beto), (l) => l.length === 1);

  // Ana, muda, sai por inatividade; o tempo é encurtado só na página dela.
  await ana.evaluate(() => ((window as any).voiceIdleMs = 8000));
  await ana.getByText("Você vai sair do canal em breve").waitFor({ timeout: 15_000 });
  await ana.getByRole("button", { name: "Continuar no canal" }).click();
  await until("continuar no canal tira o aviso", () => ana.getByText("Você vai sair do canal em breve").count(), (n) => n === 0, 3000);
  await ana.getByText("Você saiu do canal de voz depois").waitFor({ timeout: 15_000 });
  await until("Ana sai de Geral para todos", () => inChannel(beto, "Geral"), (l) => l.length === 1 && !l[0]!.includes("Ana"));
  await caio.getByRole("button", { name: "Sair do canal de voz" }).click();
  await beto.getByRole("button", { name: "Sair do canal de voz" }).click();
  await until("canais vazios", () => inChannel(ana, "Geral"), (l) => l.length === 0);

  console.log("Chat");
  ana.on("dialog", (d) => void d.accept());
  beto.on("dialog", (d) => void d.accept());
  const said = (page: Page) => page.getByRole("log", { name: "Mensagens" }).getByRole("article");
  await beto.getByRole("button", { name: "bate-papo" }).click();
  await beto.getByLabel("Mensagem para bate-papo").fill("olá, pessoal");
  await beto.getByLabel("Mensagem para bate-papo").press("Enter");
  await caio.getByRole("button", { name: /^bate-papo.*1 mensagem nova/ }).waitFor();
  console.log("  ok  Caio vê 1 mensagem nova no bate-papo");
  await caio.getByRole("button", { name: /^bate-papo/ }).click();
  await said(caio).filter({ hasText: "olá, pessoal" }).waitFor();
  await until("ao abrir, a mensagem conta como lida", () => caio.getByRole("button", { name: /mensagem nova/ }).count(), (n) => n === 0, 5000);
  // Marcação: Caio digita @an, escolhe Ana na lista com Enter, e Ana recebe som próprio e aviso.
  const box = caio.getByLabel("Mensagem para bate-papo");
  await box.fill("bora jogar ");
  await box.pressSequentially("@an");
  const marcar = caio.getByRole("listbox", { name: "Marcar alguém" });
  await marcar.getByRole("option", { name: /Ana/ }).waitFor();
  assert.equal(await marcar.getByRole("option", { name: /Beto/ }).count(), 0, "a lista filtra pelo que foi digitado");
  await box.press("Enter");
  assert.equal(await box.inputValue(), "bora jogar @ana ", "Enter escolhe a conta em vez de enviar");
  await box.pressSequentially("agora?");
  await box.press("Enter");
  await until("Ana ouve o som de marcação", () => chimes(ana), (c) => c.includes("mention"));
  assert.equal((await chimes(beto)).includes("mention"), false, "só quem foi marcado ouve");
  const mentionToast = ana.locator("[data-sonner-toast]").filter({ hasText: "Caio marcou você em bate-papo" });
  await mentionToast.waitFor({ state: "attached" });
  assert.match((await mentionToast.textContent()) ?? "", /bora jogar @Ana agora\?/, "o aviso mostra o apelido, não o login");
  await mentionToast.getByRole("button", { name: "Ver", exact: true }).click();
  await said(ana).filter({ hasText: "bora jogar @Ana agora?" }).waitFor();
  await ana.getByRole("button", { name: "Fechar o chat" }).click();
  await said(beto).filter({ hasText: "bora jogar @Ana agora?" }).getByRole("button", { name: "@Ana" }).waitFor();
  console.log("  ok  marcação com autocompletar: Ana ouve o som e vê o aviso, e a mensagem mostra @Ana");
  // Mensagem privada: Ana manda para Beto pelo cartão dele; só os dois recebem.
  await ana.getByRole("complementary", { name: "Membros" }).getByRole("button", { name: /^Beto/ }).first().click();
  await ana.getByRole("dialog", { name: "Cartão de Beto" }).getByRole("button", { name: "Mandar mensagem" }).click();
  await ana.getByLabel("Mensagem para conversa com Beto").fill("só pra você: amanhã às 20h");
  await ana.getByLabel("Mensagem para conversa com Beto").press("Enter");
  const dmToast = beto.locator("[data-sonner-toast]").filter({ hasText: "Mensagem privada de Ana" });
  await dmToast.waitFor({ state: "attached" });
  await until("Beto ouve o som da mensagem privada", () => chimes(beto), (c) => c.includes("mention"));
  const betoDms = beto.getByRole("list", { name: "Mensagens privadas" });
  await betoDms.getByRole("button", { name: /Ana.*1 mensagem nova/ }).waitFor();
  await caio.getByRole("button", { name: /^bate-papo/ }).waitFor();
  assert.equal(await caio.getByRole("list", { name: "Mensagens privadas" }).count(), 0, "Caio não vê a conversa");
  assert.equal(await caio.getByText("amanhã às 20h").count(), 0);
  await betoDms.getByRole("button", { name: /^Ana/ }).click();
  await said(beto).filter({ hasText: "só pra você: amanhã às 20h" }).waitFor();
  await beto.getByText("só vocês dois veem").waitFor();
  await beto.getByLabel("Mensagem para conversa com Ana").fill("fechado");
  await beto.getByLabel("Mensagem para conversa com Ana").press("Enter");
  await said(ana).filter({ hasText: "fechado" }).waitFor();
  // Ana fecha a conversa: some da lista dela (não da de Beto) e volta pela busca, com a mensagem destacada.
  await ana.getByRole("button", { name: "Fechar a conversa com Beto" }).click();
  await ana.getByRole("list", { name: "Mensagens privadas" }).waitFor({ state: "detached" });
  await betoDms.getByRole("button", { name: /^Ana/ }).waitFor();
  await ana.getByRole("button", { name: "Buscar mensagens" }).click();
  await ana.getByLabel("Buscar nas mensagens").fill("amanhã 20h");
  const hit = ana.getByRole("list", { name: "Resultados" }).getByRole("button");
  await hit.filter({ hasText: "em conversa com Beto" }).waitFor();
  assert.equal(await hit.count(), 1, "acha só a mensagem certa");
  if (shots) await ana.screenshot({ path: `${shots}/9c-busca.png` });
  await hit.click();
  await said(ana).filter({ hasText: "só pra você: amanhã às 20h" }).and(ana.locator('[aria-current="true"]')).waitFor();
  await ana.getByRole("list", { name: "Mensagens privadas" }).getByRole("button", { name: /^Beto/ }).waitFor();
  // Caio não acha a conversa dos dois.
  await caio.getByRole("button", { name: "Buscar mensagens" }).click();
  await caio.getByLabel("Buscar nas mensagens").fill("amanhã 20h");
  await caio.getByText("Nenhuma mensagem com").waitFor();
  await caio.keyboard.press("Escape");
  console.log("  ok  fechar a conversa privada e achar a mensagem pela busca; quem não é da conversa não acha");
  if (shots) await beto.screenshot({ path: `${shots}/9b-privada.png` });
  await beto.getByRole("button", { name: /^bate-papo/ }).click();
  await ana.getByRole("button", { name: "Fechar o chat" }).click();
  console.log("  ok  mensagem privada: só Ana e Beto recebem, com som e aviso para quem não está na conversa");
  // Foto grande: vai reduzida e em WebP.
  const photo = await caio.evaluate(async () => {
    const c = new OffscreenCanvas(3000, 2000);
    const g = c.getContext("2d")!;
    g.fillStyle = "#c63"; g.fillRect(0, 0, 3000, 2000); g.fillStyle = "#fff"; g.fillRect(500, 500, 1000, 600);
    const b = await c.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return [...new Uint8Array(await b.arrayBuffer())];
  });
  await caio.locator('input[type="file"]').setInputFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo) });
  await caio.getByRole("img", { name: "foto.webp" }).waitFor();
  await caio.getByLabel("Mensagem para bate-papo").fill("olha isso");
  await caio.getByRole("button", { name: "Enviar", exact: true }).click();
  await ana.getByRole("button", { name: /^bate-papo/ }).click();
  const image = await until("Ana vê a foto reduzida", () => ana.evaluate(() => {
    const img = document.querySelector<HTMLImageElement>('[role="log"] img[alt="foto.webp"]');
    return { w: img?.naturalWidth ?? 0, h: img?.naturalHeight ?? 0, src: img?.getAttribute("src") ?? "" };
  }), (v) => v.w === 2560 && v.h === 1707);
  const served = await ana.evaluate(async (src) => {
    const r = await fetch(src);
    return { type: r.headers.get("content-type"), nosniff: r.headers.get("x-content-type-options"), status: r.status };
  }, image.src);
  assert.deepEqual(served, { type: "image/webp", nosniff: "nosniff", status: 200 });
  // GIF vai como está, para continuar animado.
  const gif = Buffer.from("R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==", "base64");
  await ana.locator('input[type="file"]').setInputFiles({ name: "risada.gif", mimeType: "image/gif", buffer: gif });
  await ana.getByRole("img", { name: "risada.gif" }).waitFor();
  await ana.getByLabel("Mensagem para bate-papo").press("Enter");
  await until("Beto recebe o GIF", () => beto.evaluate(() =>
    document.querySelector<HTMLImageElement>('[role="log"] img[alt="risada.gif"]')?.naturalWidth ?? 0), (w) => w === 1);
  // Reações: Ana reage à foto de Caio, Beto reage junto, Ana tira a dela.
  const photoMsg = (page: Page) => said(page).filter({ hasText: "olha isso" });
  await photoMsg(ana).hover();
  await photoMsg(ana).getByRole("button", { name: "Reagir" }).click();
  // Busca em português: "fogo" acha 🔥, e Enter escolhe o primeiro.
  const emojis = ana.getByRole("dialog", { name: "Escolher emoji" });
  await emojis.getByRole("region", { name: "Bandeiras" }).getByRole("button", { name: "🇧🇷" }).waitFor({ state: "attached" });
  await emojis.getByLabel("Buscar emoji").fill("fogo");
  assert.equal(await emojis.getByRole("button").first().getAttribute("aria-label"), "🔥");
  await emojis.getByLabel("Buscar emoji").press("Enter");
  await photoMsg(beto).getByRole("button", { name: "🔥 1: Ana" }).click();
  console.log("  ok  seletor de emojis com a lista completa e busca em português");
  await photoMsg(caio).getByRole("button", { name: "🔥 2: Ana, Beto" }).waitFor();
  await photoMsg(ana).getByRole("button", { name: "🔥 2: Ana, Beto" }).click();
  await photoMsg(caio).getByRole("button", { name: "🔥 1: Beto" }).waitFor();
  console.log("  ok  reações aparecem, somam e saem para todos");

  // Chat de um canal de voz é separado do bate-papo.
  await ana.getByRole("button", { name: "Chat de Partida", exact: true }).click();
  await ana.getByLabel("Mensagem para chat de Partida").fill("bora uma?");
  await ana.getByLabel("Mensagem para chat de Partida").press("Enter");
  await caio.getByRole("button", { name: /^Chat de Partida, 1 mensagem nova/ }).waitFor();
  assert.equal(await said(beto).filter({ hasText: "bora uma?" }).count(), 0, "mensagem do chat de Partida não aparece no bate-papo");
  console.log("  ok  chat de Partida separado do bate-papo");
  if (shots) {
    await beto.screenshot({ path: `${shots}/10-chat.png` });
    await beto.setViewportSize({ width: 390, height: 800 });
    await beto.screenshot({ path: `${shots}/11-chat-celular.png` });
    await beto.setViewportSize({ width: 1280, height: 800 });
  }
  await said(beto).filter({ hasText: "olá, pessoal" }).hover();
  await beto.getByRole("button", { name: "Apagar mensagem" }).first().click();
  await until("mensagem apagada some para todos", () => said(caio).filter({ hasText: "olá, pessoal" }).count(), (n) => n === 0);
  // Quem chega depois vê o histórico.
  const duda = await person("Duda");
  await duda.getByRole("button", { name: /^bate-papo/ }).click();
  // A marcação de Caio, a foto dele e o GIF de Ana (a de Beto foi apagada).
  await until("Duda vê o histórico", () => said(duda).count(), (n) => n === 3);
  await duda.context().close();
  const outsider = await Promise.all([
    fetch(`${base}/api/files`, { method: "POST", headers: { Origin: base, "Content-Type": "image/gif" }, body: "GIF89a" }),
    fetch(base + image.src),
  ]);
  assert.deepEqual(outsider.map((r) => r.status), [401, 401], "sem login não se envia nem se vê arquivo");
  console.log("  ok  sem login, arquivos são recusados (envio e leitura)");
  await until("Ana saiu da lista de Duda", () => online(ana).count(), (n) => n === 3);

  console.log("Perfis, tags e aviso");
  const footer = (page: Page, nick: string) => members(page).getByRole("button", { name: new RegExp(`^${nick}`) });
  await footer(ana, "Ana").click();
  const face = await ana.evaluate(async () => {
    const c = new OffscreenCanvas(600, 400);
    const g = c.getContext("2d")!;
    g.fillStyle = "#0090ff"; g.fillRect(0, 0, 600, 400);
    return [...new Uint8Array(await (await c.convertToBlob({ type: "image/png" })).arrayBuffer())];
  });
  await ana.getByLabel("Arquivo da foto de perfil").setInputFiles({ name: "eu.png", mimeType: "image/png", buffer: Buffer.from(face) });
  await ana.getByRole("button", { name: "Remover foto" }).waitFor();
  await ana.keyboard.press("Escape");
  await until("Beto vê a foto de Ana, quadrada", () => beto.evaluate(() => {
    const img = [...document.querySelectorAll<HTMLImageElement>("aside img")].find((i) => i.src.includes("/avatars/"));
    return img?.naturalWidth ? `${img.naturalWidth}x${img.naturalHeight}` : "";
  }), (v) => v === "512x512");
  await ana.getByLabel("Mensagem para chat de Partida").fill("agora com foto");
  await ana.getByLabel("Mensagem para chat de Partida").press("Enter");
  await until("a mensagem nova leva a foto", () => ana.evaluate(() =>
    document.querySelectorAll('[role="log"] img[src*="/avatars/"]').length), (n) => n === 1);

  await footer(beto, "Ana").click();
  const anaCard = beto.getByRole("dialog", { name: "Cartão de Ana" });
  await anaCard.getByRole("button", { name: "Tag" }).click();
  await anaCard.getByLabel("Nome da tag nova").fill("Sniper");
  await anaCard.getByRole("radio", { name: "Cor #e5484d" }).click();
  await anaCard.getByRole("button", { name: "Criar e pôr a tag" }).click();
  await anaCard.getByRole("button", { name: "Tirar a tag Sniper" }).waitFor();
  await beto.keyboard.press("Escape");
  await footer(caio, "Ana").click();
  await caio.getByRole("dialog", { name: "Cartão de Ana" }).getByText("Sniper").waitFor();
  console.log("  ok  tag criada por Beto aparece no cartão de Ana para Caio");
  await caio.keyboard.press("Escape");
  await footer(caio, "Caio").click();
  const caioCard = caio.getByRole("dialog", { name: "Cartão de Caio" });
  await caioCard.getByRole("button", { name: "Tag" }).click();
  await caioCard.getByRole("menuitemcheckbox", { name: /Sniper/ }).click();
  await caioCard.getByRole("button", { name: "Tirar a tag Sniper" }).waitFor();
  await caio.keyboard.press("Escape");
  await until("Ana vê a tag em Caio, na lista", () => members(ana).getByTitle("Sniper").count(), (n) => n === 2);
  if (shots) await beto.screenshot({ path: `${shots}/12-perfis.png` });

  const announce = async (page: Page, text: string) => {
    await page.getByRole("button", { name: "Aviso", exact: true }).click();
    await page.getByLabel("Texto do aviso").fill(text);
    await page.getByRole("button", { name: "Mandar aviso" }).click();
  };
  const bannerText = (page: Page, text: string) => page.getByRole("status", { name: "Aviso" }).getByText(text);
  await announce(beto, "Partida em 5 minutos, entrem no canal Partida");
  await bannerText(ana, "Partida em 5 minutos").waitFor();
  console.log("  ok  aviso de Beto aparece no topo para Ana");
  await until("trombeta toca para Beto e para Ana", async () => [
    (await chimes(beto)).filter((k) => k === "fanfare").length, (await chimes(ana)).filter((k) => k === "fanfare").length,
  ], (v) => v[0] === 1 && v[1] === 1);
  await beto.getByRole("button", { name: "Aviso", exact: true }).click();
  await beto.getByText("Você pode mandar outro em 10 minutos").waitFor();
  assert.equal(await beto.getByRole("button", { name: "Mandar aviso" }).isDisabled(), true);
  await beto.keyboard.press("Escape");
  await announce(caio, "GG pessoal");
  await beto.getByText("+1 na fila").waitFor();
  if (shots) await beto.screenshot({ path: `${shots}/13-aviso.png` });
  // Ana (Admin) não espera e passa na frente da fila; depois derruba o aviso no ar.
  await announce(ana, "Urgente: troquem de servidor");
  await beto.getByText("+2 na fila").waitFor();
  await ana.getByRole("status", { name: "Aviso" }).getByRole("button", { name: "Derrubar" }).click();
  await bannerText(beto, "Urgente: troquem de servidor").waitFor();
  console.log("  ok  aviso do Admin fura a fila e o aviso no ar pode ser derrubado");
  await until("e toca de novo quando o próximo entra", async () => (await chimes(beto)).filter((k) => k === "fanfare").length, (n) => n === 2);
  await ana.getByRole("status", { name: "Aviso" }).getByRole("button", { name: "Derrubar" }).click();
  await bannerText(beto, "GG pessoal").waitFor();
  console.log("  ok  depois vem o de Caio, na ordem");

  console.log("Cassino");
  const table = ana.getByRole("region", { name: "Mesa de blackjack" });
  await ana.getByRole("listitem", { name: "Cassino", exact: true }).getByRole("button").click();
  await table.waitFor();
  // No celular as abas do centro somem, menos com a mesa aberta.
  await ana.setViewportSize({ width: 390, height: 800 });
  await ana.getByRole("tab", { name: "Mesa" }).waitFor();
  await ana.setViewportSize({ width: 1280, height: 800 });
  await ana.getByRole("button", { name: "Fechar a mesa" }).click();
  await table.waitFor({ state: "detached" });
  console.log("  ok  Cassino: a mesa abre no centro pela lista, com aba própria também no celular, e fecha");

  // Uma rodada de verdade: Ana e Beto jogam, Caio só assiste.
  const tableOf = (page: Page) => page.getByRole("region", { name: "Mesa de blackjack" });
  const seatOf = (page: Page, n: number, nick: string) => tableOf(page).getByRole("group", { name: `Cadeira ${n}: ${nick}` });
  const bankOf = (page: Page) => tableOf(page).getByRole("status", { name: "Banca" });
  const press = (page: Page, name: string) => tableOf(page).getByRole("button", { name, exact: true }).click();
  // Arrasta uma ficha da barra até um campo de aposta da própria cadeira, na mesa.
  const dragChip = async (page: Page, chip: string, spot: string) => {
    const from = (await tableOf(page).getByRole("button", { name: chip, exact: true }).boundingBox())!;
    const to = (await tableOf(page).locator(`[data-drop="${spot}"][data-seat-spot]`).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await tableOf(page).getByRole("button", { name: SPOT_NAMES[spot]!, exact: true }).getByText(spot === "main" ? "100" : "10", { exact: true }).waitFor();
  };
  const SPOT_NAMES: Record<string, string> = { main: "Aposta principal", pairs: "Perfect Pairs", three: "21+3" };
  // Caio pediu menos movimento ao sistema: as animações viram fades curtos.
  await caio.emulateMedia({ reducedMotion: "reduce" });
  for (const page of [ana, beto, caio]) {
    await page.getByRole("listitem", { name: "Cassino", exact: true }).getByRole("button").click();
    await tableOf(page).waitFor();
  }
  // Na página de Caio, mede quanto cada mudança da mesa leva até as cartas pararem (opacidade 1, sem will-change).
  await caio.evaluate(() => {
    const w = window as any;
    w.settleTimes = [];
    const region = document.querySelector('[aria-label="Mesa de blackjack"]')!;
    let since = 0;
    const moving = () => [...region.querySelectorAll<HTMLElement>("[data-card], [data-card] .card-inner")]
      .some((el) => el.style.willChange || getComputedStyle(el).opacity !== "1");
    const check = () => {
      if (moving()) return requestAnimationFrame(check);
      w.settleTimes.push(Math.round(performance.now() - since));
      since = 0;
    };
    new MutationObserver(() => {
      if (since) return;
      since = performance.now();
      requestAnimationFrame(check);
    }).observe(region, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  await press(ana, "Sentar na cadeira 1");
  await seatOf(beto, 1, "Ana").waitFor();
  assert.equal(await tableOf(ana).getByRole("button", { name: "Sentar na cadeira 2" }).count(), 0, "quem já sentou não senta de novo");
  await press(beto, "Sentar na cadeira 2");
  await seatOf(ana, 2, "Beto").waitFor();
  // Ana arrasta uma ficha de 100 até o campo principal acima das cartas e clica duas de 5 no Perfect Pairs.
  await dragChip(ana, "Ficha de 100", "main");
  await press(ana, "Perfect Pairs");
  await press(ana, "Ficha de 5");
  await press(ana, "Ficha de 5");
  await tableOf(ana).getByRole("button", { name: "Perfect Pairs", exact: true }).getByText("10", { exact: true }).waitFor();
  if (shots) await ana.screenshot({ path: `${shots}/cassino-16-aposta.png` });
  await press(ana, "Apostar");
  await press(beto, "Ficha de 50");
  // Tarefas longas na página de Ana durante a distribuição: a animação não pode travar o jogo de quem transmite.
  await ana.evaluate(() => {
    const w = window as any;
    w.longtasks = [];
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) w.longtasks.push(Math.round(e.duration));
    }).observe({ type: "longtask" });
  });
  await press(beto, "Apostar");
  if (shots) {
    await seatOf(ana, 2, "Beto").getByText("10♣", { exact: true }).waitFor();
    await ana.waitForTimeout(450);
    await ana.screenshot({ path: `${shots}/cassino-16b-distribuindo.png` });
  }
  // As duas cartas de cada um aparecem para todos, inclusive para quem só assiste.
  for (const page of [ana, beto, caio]) {
    await seatOf(page, 1, "Ana").getByText("10♥", { exact: true }).nth(1).waitFor();
    await seatOf(page, 2, "Beto").getByText("6♦", { exact: true }).waitFor();
  }
  await seatOf(ana, 1, "Ana").getByText("Perfect Pairs: Par perfeito").waitFor();
  await seatOf(ana, 1, "Ana").getByText("+250").waitFor();
  // A distribuição inteira (seis cartas em arco) já terminou.
  await ana.waitForTimeout(1500);
  const longtasks = await ana.evaluate(() => (window as any).longtasks as number[]);
  assert.ok(longtasks.every((ms) => ms <= 50), `tarefas longas durante a distribuição: ${longtasks.join(", ")} ms`);
  await tableOf(ana).getByRole("button", { name: "Pedir", exact: true }).waitFor();
  assert.equal(await tableOf(caio).getByRole("button", { name: "Pedir", exact: true }).count(), 0, "Caio não joga");
  assert.equal(await tableOf(beto).getByRole("button", { name: "Pedir", exact: true }).count(), 0, "não é a vez de Beto");
  if (shots) await ana.screenshot({ path: `${shots}/cassino-17-vez.png` });
  console.log("  ok  Cassino: Ana e Beto sentam e apostam, todos veem as cartas e o Perfect Pairs pago, só quem joga vê os botões");
  await press(ana, "Parar");
  // Ana troca de aba (vai jogar) enquanto Beto pede, estoura e o dealer paga: nada fica na fila.
  const visibility = (page: Page, hidden: boolean) => page.evaluate((hidden) => {
    if (hidden) {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    } else {
      delete (document as any).hidden;
      delete (document as any).visibilityState;
    }
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
  await visibility(ana, true);
  await press(beto, "Pedir");
  await seatOf(caio, 2, "Beto").getByText("Estourou").waitFor();
  await seatOf(caio, 1, "Ana").getByText("Ganhou +100").waitFor();
  await seatOf(ana, 1, "Ana").getByText("Ganhou +100").waitFor();
  await visibility(ana, false);
  const backAfter = await ana.evaluate(() => new Promise<number>((done) => {
    const region = document.querySelector('[aria-label="Mesa de blackjack"]')!;
    const start = performance.now();
    const check = () => {
      const busy = region.querySelector("[data-fx]")!.childElementCount > 0
        || [...region.querySelectorAll<HTMLElement>("[data-card], [data-card] .card-inner")]
          .some((el) => el.style.willChange || getComputedStyle(el).opacity !== "1");
      const ms = performance.now() - start;
      if (!busy || ms > 1000) done(busy ? -1 : Math.round(ms));
      else requestAnimationFrame(check);
    };
    check();
  }));
  assert.ok(backAfter >= 0 && backAfter <= 200, `ao voltar para a aba, a mesa de Ana ainda animava (${backAfter} ms)`);
  console.log("  ok  Cassino: com a aba escondida nada se acumula, e ao voltar a mesa já está parada", backAfter);
  await bankOf(ana).getByText("Pontos: +350").waitFor();
  await bankOf(beto).getByText("Pontos: −50").waitFor();
  assert.equal(await tableOf(caio).getByRole("button", { name: "Parar", exact: true }).count(), 0, "Caio não joga");
  await tableOf(caio).getByText("Baralho novo embaralhado").waitFor();
  const slowest = await until("com menos movimento, as cartas de Caio chegam ao fim em menos de 1 s a cada mudança (ms)",
    () => caio.evaluate(() => Math.max(-1, ...(window as any).settleTimes as number[])), (ms) => ms >= 0);
  assert.ok(slowest < 1000, `cartas paradas só depois de ${slowest} ms`);
  await until("Beto ouve as cartas, as fichas e o próprio estouro", () => beto.evaluate(() => (window as any).casinoSounds as string[]),
    (s) => ["card", "chip", "bust"].every((k) => s.includes(k)));
  if (shots) await caio.screenshot({ path: `${shots}/cassino-18-pagamento.png` });
  await ana.setViewportSize({ width: 390, height: 800 });
  const seats = tableOf(ana).getByRole("list", { name: "Cadeiras" });
  await until("no celular as cadeiras viram uma fileira rolável, sem alargar a página", () => seats.evaluate((el) =>
    el.scrollWidth > el.clientWidth && document.documentElement.scrollWidth <= innerWidth), (v) => v);
  await ana.setViewportSize({ width: 1280, height: 800 });
  console.log("  ok  Cassino: Ana para, Beto estoura, o dealer paga e a banca de cada um mostra o saldo");

  // Banca e ranking: Beto pega emprestado, Ana perdoa a dívida e começa uma nova temporada.
  const rankingOf = async (page: Page) => {
    await tableOf(page).getByRole("button", { name: "Ranking", exact: true }).click();
    return page.getByRole("dialog", { name: "Ranking do Cassino" });
  };
  const closeRanking = async (page: Page) => {
    const dialog = page.getByRole("dialog", { name: "Ranking do Cassino" });
    await dialog.getByRole("button", { name: "Fechar" }).click();
    await dialog.waitFor({ state: "detached" });
  };
  await press(beto, "Pedir 1.000");
  await bankOf(beto).getByText("Dívida 1.000").waitFor();
  await bankOf(beto).getByText("Pontos: −50").waitFor();
  let ranking = await rankingOf(beto);
  await ranking.getByRole("list", { name: "Ranking" }).getByRole("listitem").filter({ hasText: "Beto" }).getByText("1 empréstimo").waitFor();
  assert.equal(await ranking.getByRole("button", { name: "Nova temporada" }).count(), 0, "Beto não tem o poder");
  assert.equal(await ranking.getByRole("button", { name: /^Perdoar dívida/ }).count(), 0, "Beto não perdoa dívidas");
  await closeRanking(beto);
  ranking = await rankingOf(ana);
  // Os confirm() da Ana já são aceitos pelo ouvinte do começo do teste.
  const anaRow = ranking.getByRole("list", { name: "Ranking" }).getByRole("listitem").filter({ hasText: "Ana" });
  await anaRow.getByText("+350", { exact: true }).waitFor();
  await anaRow.getByText("👑").waitFor();
  await ranking.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  if (shots) await ana.screenshot({ path: `${shots}/cassino-20-ranking.png` });
  await ranking.getByRole("button", { name: "Perdoar dívida de Beto" }).click();
  await bankOf(beto).getByText("Pontos: +950").waitFor();
  await closeRanking(ana);
  // Os títulos da rodada estão antes na fila do banner: Ana derruba até chegar o perdão.
  const forgiven = bannerText(beto, "🙏 Ana perdoou a dívida de Beto (1.000)");
  for (let i = 0; i < 5 && !(await forgiven.isVisible()); i++) {
    await ana.getByRole("status", { name: "Aviso" }).getByRole("button", { name: "Derrubar" }).click();
    await forgiven.waitFor({ timeout: 2000 }).catch(() => {});
  }
  await forgiven.waitFor();
  console.log("  ok  Cassino: Beto pega emprestado, o ranking mostra, e Ana perdoa a dívida com anúncio no banner");
  ranking = await rankingOf(ana);
  await ranking.getByRole("button", { name: "Nova temporada" }).click();
  await bankOf(beto).getByText("Pontos: 0").waitFor();
  await anaRow.getByText("0", { exact: true }).waitFor();
  await ranking.getByRole("tab", { name: "Temporadas" }).click();
  const season1 = ranking.getByRole("list", { name: "Temporadas" }).getByRole("listitem").filter({ hasText: "Temporada 1" });
  const podium = season1.getByRole("list", { name: "Os 3 primeiros" }).getByRole("listitem");
await podium.first().filter({ hasText: "Beto" }).getByText("+950").waitFor();
assert.equal(await podium.count(), 3, "os 3 primeiros da temporada");
  if (shots) await ana.screenshot({ path: `${shots}/cassino-21-temporadas.png` });
  await closeRanking(ana);
  await bankOf(ana).getByText("Pontos: 0").waitFor();
  console.log("  ok  Cassino: nova temporada volta todos a 1.000 e a temporada 1 vai para o histórico");
  // O poder é conferido no servidor, não só escondendo os botões: Beto pede direto pelo WebSocket.
  const refusal = (page: Page, op: string, args: object) => page.evaluate(([op, args]) => new Promise<string>((done) => {
    const ws = (window as any).sockets.at(-1) as WebSocket;
    const n = 1e9 + Math.random();
    ws.addEventListener("message", function answer({ data }) {
      const msg = data === "pong" ? null : JSON.parse(data);
      if (msg?.n !== n) return;
      ws.removeEventListener("message", answer);
      done(msg.t === "err" ? msg.error : "aceito");
    });
    ws.send(JSON.stringify({ t: "req", n, op, args }));
  }), [op, args] as const);
  const anaId = await ana.evaluate(() => fetch("/api/me").then((r) => r.json()).then((me) => me.account.id as string));
  for (const [op, args] of [["casinoSeason", {}], ["casinoForgive", { account: anaId }]] as const) {
    assert.equal(await refusal(beto, op, args), "Você não tem permissão para isso", op);
  }
  console.log("  ok  Cassino: sem o poder, o servidor recusa nova temporada e perdão");
  for (const page of [ana, beto]) await tableOf(page).getByRole("button", { name: "Levantar" }).click();

  // Quem não age: Caio aposta sozinho e deixa o prazo acabar. Na segunda rodada seguida, é levantado.
  // O sapato viciado recomeçou: na primeira rodada Caio fica com 10♥ e 9♣ (19) contra 10♣ e 10♥ do dealer (20),
  // e perde sem precisar agir. Na segunda, 6♦ e K♠ (16) contra 7♦ e 2♠; as 8 cartas acabam e o dealer compra de
  // um sapato embaralhado de verdade, então o resultado dessa rodada não é conferido, só a cadeira vazia.
  await press(caio, "Sentar na cadeira 3");
  const caioSeat = seatOf(beto, 3, "Caio");
  await caioSeat.waitFor();
  const betAlone = async () => {
    await press(caio, "Ficha de 100");
    await press(caio, "Apostar");
    await tableOf(caio).getByRole("button", { name: "Parar", exact: true }).waitFor();
  };
  await betAlone();
  await caioSeat.getByText("Perdeu").waitFor();
  assert.equal(await caioSeat.count(), 1, "uma vez sem agir ainda não levanta");
  await betAlone();
  await caioSeat.waitFor({ state: "detached" });
  await tableOf(caio).getByRole("button", { name: "Sentar na cadeira 3" }).waitFor();
  console.log("  ok  Cassino: quem deixa o prazo acabar em duas rodadas seguidas é levantado");
  // Quem senta e fecha a aba libera a cadeira: a mesa não fica esperando a aposta de quem já foi embora.
  const leaver = await open("Duda");
  await signIn(leaver, "Duda");
  await leaver.getByRole("listitem", { name: "Cassino", exact: true }).getByRole("button").click();
  await press(leaver, "Sentar na cadeira 4");
  const leaverSeat = seatOf(beto, 4, "Duda");
  await leaverSeat.waitFor();
  await leaver.context().close();
  await leaverSeat.waitFor({ state: "detached" });
  await tableOf(beto).getByRole("button", { name: "Sentar na cadeira 4" }).waitFor();
  console.log("  ok  Cassino: quem senta e fecha a aba libera a cadeira");
  for (const page of [ana, beto, caio]) {
    await page.getByRole("button", { name: "Fechar a mesa" }).click();
    await tableOf(page).waitFor({ state: "detached" });
  }

  console.log("Cargos e moderação");
  const cardOf = (page: Page, nick: string) => page.getByRole("dialog", { name: `Cartão de ${nick}` });
  const openCard = async (page: Page, nick: string) => {
    // Fora da lista de mensagens privadas, onde clicar abre a conversa em vez do cartão.
    await page.locator("aside ul:not([aria-label='Mensagens privadas'])").getByRole("button", { name: new RegExp(`^${nick}`) }).first().click();
    return cardOf(page, nick);
  };
  // Ana cria o cargo Moderador (silenciar) e dá a Beto.
  let c = await openCard(ana, "Beto");
  await c.getByRole("button", { name: "Tag" }).click();
  await c.getByLabel("Nome da tag nova").fill("Moderador");
  await c.getByRole("radio", { name: "Cor #0090ff" }).click();
  await c.getByLabel("Silenciar").check();
  await c.getByRole("button", { name: "Criar e pôr o cargo" }).click();
  await c.getByRole("button", { name: "Tirar a tag Moderador" }).waitFor();
  if (shots) await ana.screenshot({ path: `${shots}/15-cargo.png` });
  await ana.keyboard.press("Escape");
  c = await openCard(beto, "Beto");
  assert.equal(await c.getByRole("button", { name: "Tirar a tag Moderador" }).count(), 0, "Beto não tira o próprio cargo");
  await beto.keyboard.press("Escape");
  c = await openCard(beto, "Ana");
  assert.equal(await c.getByRole("region", { name: "Moderação" }).count(), 0, "Beto não modera Ana (Admin)");
  await beto.keyboard.press("Escape");
  console.log("  ok  cargo criado; Beto não mexe no próprio cargo nem modera a Admin");

  // Beto silencia Caio num canal de voz.
  await beto.getByRole("button", { name: /^Geral/ }).click();
  await caio.getByRole("button", { name: /^Geral/ }).click();
  await beto.getByText("Conectado em Geral").waitFor();
  await caio.getByText("Conectado em Geral").waitFor();
  await until("Beto ouve Caio", () => hearing(beto), (l) => l.length === 1 && l[0]! > 0.05);
  c = await openCard(beto, "Caio");
  await c.getByRole("button", { name: "Silenciar para todos" }).click();
  await beto.keyboard.press("Escape");
  await caio.getByRole("button", { name: "Microfone silenciado pela moderação" }).waitFor();
  assert.equal(await caio.getByRole("button", { name: "Microfone silenciado pela moderação" }).isDisabled(), true);
  await until("ninguém ouve Caio silenciado", () => hearing(beto), (l) => l.length === 0);
  await caio.reload();
  await inRoom(caio, "Caio");
  await caio.getByRole("button", { name: /^Geral/ }).click();
  await caio.getByText("Conectado em Geral").waitFor();
  await caio.getByRole("button", { name: "Microfone silenciado pela moderação" }).waitFor();
  console.log("  ok  Caio silenciado continua travado depois de recarregar");
  await until("Ana vê Caio em Geral", () => inChannel(ana, "Geral"), (l) => l.some((t) => t.includes("Caio")));
  if (shots) await beto.screenshot({ path: `${shots}/16-silenciado.png` });
  c = await openCard(ana, "Caio");
  await c.getByRole("button", { name: "Tirar silêncio" }).click();
  await caio.getByRole("button", { name: "Ligar microfone" }).waitFor();
  await caio.getByRole("button", { name: "Ligar microfone" }).click();
  await until("Beto volta a ouvir Caio", () => hearing(beto), (l) => l.length === 1 && l[0]! > 0.05);
  // Ana move Caio para Partida.
  await c.getByLabel("Mover Caio para").selectOption("Partida");
  await ana.keyboard.press("Escape");
  await caio.getByText("Conectado em Partida").waitFor();
  await until("Beto vê Caio em Partida e para de ouvi-lo", async () => ({
    partida: await inChannel(beto, "Partida"), hearing: (await hearing(beto)).length,
  }), (v) => v.partida.length === 1 && v.partida[0]!.includes("Caio") && v.hearing === 0);
  // Arrastar para outro canal também move, mas só para quem tem o poder Mover pessoas.
  const caioIn = (page: Page, channel: string) =>
    page.getByRole("list", { name: `Em ${channel}`, exact: true }).getByRole("listitem").filter({ hasText: "Caio" });
  assert.equal(await caioIn(beto, "Partida").getAttribute("draggable"), "false", "Beto (sem Mover pessoas) não arrasta");
  assert.equal(await caioIn(ana, "Partida").getAttribute("draggable"), "true");
  await caioIn(ana, "Partida").dragTo(ana.getByRole("button", { name: /^Conversa/ }));
  await caio.getByText("Conectado em Conversa").waitFor();
  await until("Beto vê Caio em Conversa", () => inChannel(beto, "Conversa"), (l) => l.some((t) => t.includes("Caio")));
  console.log("  ok  Admin arrasta Caio para outro canal; quem não tem o poder não arrasta");

  // Prisão: Caio compartilha a tela e Ana o arrasta para a Prisão. Sai da voz, a tela continua.
  await caio.getByRole("button", { name: "Compartilhar tela" }).click();
  await caio.getByRole("button", { name: "Escolher tela" }).click();
  await caio.getByText("Você está compartilhando").waitFor({ timeout: 20_000 });
  await caioIn(ana, "Conversa").dragTo(ana.getByRole("listitem", { name: "Prisão", exact: true }));
  await caio.getByText("Você foi mandado para a prisão").waitFor();
  await caio.getByText("Conectado em Conversa").waitFor({ state: "detached" });
  const prisoners = (page: Page) => page.getByRole("list", { name: "Na Prisão" }).getByRole("listitem");
  await prisoners(beto).filter({ hasText: "Caio" }).waitFor();
  assert.match((await prisoners(beto).first().textContent()) ?? "", /Foi para a prisão 1 vez/);
  assert.equal(await caio.getByRole("button", { name: "Parar de compartilhar" }).count(), 1, "a tela de Caio continua");
  await beto.getByRole("button", { name: "Assistir a tela de Caio" }).first().waitFor({ state: "attached" });
  // Na prisão, Caio não entra em canal de voz nem começa outra transmissão.
  await caio.getByRole("button", { name: /^Geral/ }).click();
  await caio.getByText(/Você está na prisão\. Sai em \d+ s\./).first().waitFor();
  await caio.getByRole("status").filter({ hasText: /Você sai da prisão em \d+ s e volta para o canal em que estava\./ }).waitFor();
  await caio.getByRole("button", { name: "Parar de compartilhar" }).click();
  assert.equal(await caio.getByRole("button", { name: "Compartilhar tela" }).isDisabled(), true, "na prisão não começa a compartilhar");
  assert.equal(await prisoners(beto).first().getAttribute("draggable"), "false", "Beto (sem Mover pessoas) não solta");
  if (shots) await ana.screenshot({ path: `${shots}/16b-prisao.png` });
  // Na prisão dá para ver a mesa, mas não para sentar.
  await caio.getByRole("listitem", { name: "Cassino", exact: true }).getByRole("button").click();
  await tableOf(caio).getByRole("button", { name: "Sentar na cadeira 1" }).click();
  await caio.getByText("Na prisão não dá para sentar na mesa").waitFor();
  assert.equal(await tableOf(caio).getByRole("group", { name: "Cadeira 1: Caio" }).count(), 0, "preso não senta");
  await caio.getByRole("button", { name: "Fechar a mesa" }).click();
  await tableOf(caio).waitFor({ state: "detached" });
  console.log("  ok  Prisão: o preso vê a mesa do Cassino, mas não senta");
  // Ana arrasta Caio da Prisão para Geral: ele é solto e pode entrar na voz; a conta de idas fica.
  await prisoners(ana).filter({ hasText: "Caio" }).dragTo(ana.getByRole("button", { name: /^Geral/ }));
  await prisoners(caio).first().waitFor({ state: "detached" });
  assert.equal(await caio.getByRole("button", { name: "Compartilhar tela" }).isDisabled(), false);
  // Solto ao ser arrastado para Geral, Caio já entra em Geral sozinho.
  await caio.getByText("Conectado em Geral").waitFor();
  await until("Beto vê Caio em Geral", () => inChannel(beto, "Geral"), (l) => l.some((t) => t.includes("Caio")));
  await (await openCard(beto, "Caio")).getByText("Foi para a prisão 1 vez").waitFor();
  await beto.keyboard.press("Escape");
  console.log("  ok  Prisão: sai da voz, a tela segue, não entra em voz nem compartilha de novo; arrastado para Geral, volta direto, e a conta de idas fica");
  // De novo na prisão, saindo de Geral: passados 15 s, Caio é solto sozinho e volta para Geral.
  await (await openCard(ana, "Caio")).getByRole("button", { name: "Mandar para a prisão" }).click();
  await ana.keyboard.press("Escape");
  await caio.getByText("Você foi mandado para a prisão").waitFor();
  await caio.getByText("Conectado em Geral").waitFor({ state: "detached" });
  await caio.getByText("Conectado em Geral").waitFor({ timeout: 25_000 });
  await caio.getByText("Você saiu da prisão e voltou para Geral.").first().waitFor();
  await prisoners(beto).first().waitFor({ state: "detached" });
  await until("Beto vê Caio em Geral", () => inChannel(beto, "Geral"), (l) => l.some((t) => t.includes("Caio")));
  const caioProfile = await openCard(beto, "Caio");
  await caioProfile.getByText("Foi para a prisão 2 vezes").waitFor();
  // Clicar na foto do cartão abre a foto ampliada num modal, sem sair da sala.
  await caioProfile.getByRole("button", { name: "Ver a foto de Caio ampliada" }).click();
  const bigPhoto = beto.getByRole("dialog", { name: "Caio" });
  await bigPhoto.waitFor();
  const side = (await bigPhoto.locator("img").boundingBox())!.width;
  assert.ok(side >= 300, `a foto ampliada tem ${side}px`);
  await bigPhoto.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
  if (shots) await beto.screenshot({ path: `${shots}/16c-foto.png` });
  await beto.keyboard.press("Escape");
  await bigPhoto.waitFor({ state: "detached" });
  console.log("  ok  Prisão: depois de 15 s o preso é solto sozinho e volta para o canal de onde saiu");
  await caio.getByRole("button", { name: "Sair do canal de voz" }).click();
  await beto.getByRole("button", { name: "Sair do canal de voz" }).click();

  // Ana edita a mensagem de Caio; Caio vê "(editada)".
  await ana.getByRole("button", { name: /^bate-papo/ }).click();
  await photoMsg(ana).hover();
  await photoMsg(ana).getByRole("button", { name: "Editar mensagem" }).click();
  await ana.getByLabel("Novo texto da mensagem").fill("olha isso aqui");
  await ana.getByLabel("Novo texto da mensagem").press("Enter");
  if (!(await caio.getByRole("region", { name: "bate-papo" }).count())) await caio.getByRole("button", { name: /^bate-papo/ }).click();
  await said(caio).filter({ hasText: "olha isso aqui(editada)" }).waitFor();
  console.log("  ok  Admin edita a mensagem de outro e todos veem (editada)");

  // Duda esqueceu a senha: Ana gera outra pela lista de contas, e Duda entra com ela.
  await ana.getByRole("button", { name: "Contas" }).click();
  const contas = ana.getByRole("list", { name: "Todas as contas" });
  const rename = async (from: string, to: string) => {
    if (!(await cardOf(ana, from).count())) await contas.getByRole("button", { name: new RegExp(`^${from}(?![a-z])`) }).click();
    const card = cardOf(ana, from);
    // Espera o cartão terminar de abrir antes de digitar.
    await card.getByRole("button", { name: "Gerar senha nova" }).click({ trial: true });
    await card.getByLabel(`Apelido de ${from}`).fill(to);
    await card.getByRole("button", { name: "Trocar apelido" }).click();
    await contas.getByRole("button", { name: new RegExp(`^${to}(?![a-z])`) }).waitFor();
  };
  await rename("Duda", "Dudinha");
  await rename("Dudinha", "Duda");
  assert.equal(await cardOf(ana, "Duda").count(), 1, "o cartão e a janela de Contas continuam abertos");
  console.log("  ok  Admin troca o apelido de outra conta");
  await cardOf(ana, "Duda").getByRole("button", { name: "Gerar senha nova" }).click();
  const fresh = await cardOf(ana, "Duda").locator("code").textContent();
  assert.match(fresh ?? "", /^[a-z2-9]{12}$/);
  await ana.keyboard.press("Escape");
  await cardOf(ana, "Duda").waitFor({ state: "detached" });
  await ana.getByRole("dialog", { name: "Contas" }).getByRole("button", { name: "Fechar" }).click();
  await contas.waitFor({ state: "detached" });
  const duda2 = await open("Duda");
  await duda2.getByLabel("Usuário").fill("duda");
  await duda2.getByLabel("Senha", { exact: true }).fill(secret("Duda"));
  await duda2.locator("form").getByRole("button", { name: "Entrar" }).click();
  await duda2.getByText("Usuário ou senha incorretos").waitFor();
  await signIn(duda2, "Duda", fresh!);
  console.log("  ok  senha antiga recusada, senha nova gerada pelo Admin entra");
  await duda2.context().close();

  // A mesma conta em outra aba fecha a primeira.
  const caio2 = await caio.context().newPage();
  await caio2.goto(base);
  await inRoom(caio2, "Caio");
  await caio.getByText("Você abriu a sala em outra aba").waitFor();
  await caio2.close();
  await caio.getByRole("button", { name: "Entrar de novo" }).click();
  await inRoom(caio, "Caio");
  console.log("  ok  outra aba da mesma conta substitui a primeira");

  // Ana tira Caio da sala: ele volta para o login com o motivo. Ele estava sentado na mesa e levanta junto.
  for (const page of [caio, beto]) {
    await page.getByRole("listitem", { name: "Cassino", exact: true }).getByRole("button").click();
    await tableOf(page).waitFor();
  }
  await press(caio, "Sentar na cadeira 1");
  const kickedSeat = seatOf(beto, 1, "Caio");
  await kickedSeat.waitFor();
  c = await openCard(ana, "Caio");
  await c.getByRole("button", { name: "Tirar da sala" }).click();
  await caio.getByText("Você foi tirado da sala").waitFor();
  await kickedSeat.waitFor({ state: "detached" });
  await beto.getByRole("button", { name: "Fechar a mesa" }).click();
  await tableOf(beto).waitFor({ state: "detached" });
  await caio.getByRole("tab", { name: "Entrar" }).waitFor();
  if (shots) await caio.screenshot({ path: `${shots}/17-tirado.png` });
  await until("Caio some da sala e vai para Fora da sala", () => members(beto).locator('li[data-status="offline"]').getByText("Caio").count(), (n) => n === 1);
  console.log("  ok  Admin tira Caio da sala e a sessão dele acaba");

  console.log("Saída");
  await ana.getByRole("button", { name: "Sair", exact: true }).click();
  await ana.getByRole("tab", { name: "Entrar" }).waitFor();
  await until("Ana saiu da lista", () => online(beto).count(), (n) => n === 1);
  await until("Beto ouve o som de saída", () => chimes(beto), (c) => c.at(-1) === "leave");

  console.log("Proteções");
  const visitor = await open("Visitante", `${base}/s/abc123`);
  await visitor.getByRole("tab", { name: "Entrar" }).waitFor();
  assert.equal(new URL(visitor.url()).pathname, "/", "link antigo vira o endereço único");
  const anonymous = await visitor.evaluate(() => new Promise<number>((done) => {
    const ws = new WebSocket(`ws://${location.host}/api/room`);
    ws.onopen = () => ws.send(JSON.stringify({ t: "hello" }));
    ws.onclose = (e) => done(e.code);
  }));
  assert.equal(anonymous, 4007, "sem sessão, a sala recusa");
  await visitor.context().close();
  assert.equal((await fetch(`${base}/api/me`)).status, 401, "sem cookie não há perfil");
  console.log("  ok  sem sessão a sala recusa, e link antigo leva ao início");
  const { get } = await import("node:http");
  const foreign = await new Promise((done, fail) =>
    get(`${base}/api/room`, {
      headers: { Connection: "Upgrade", Upgrade: "websocket", Origin: "https://outro.example", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" },
    }, (r) => done(r.statusCode)).on("upgrade", () => done(101)).on("error", fail));
  assert.notEqual(foreign, 101, "outro site não abre a sala");
  console.log("  ok  origem externa recusada", foreign);

  console.log("Limite mensal");
  // Outro servidor, com o teto em zero: ninguém começa a transmitir.
  process.env.SFU_PORT = "8792";
  process.env.USAGE_LIMIT_GB = "0";
  process.env.DEV_ROOM_PASSWORD = password;
  const capped = await createServer({ mode: "offline", server: { port: 5398, strictPort: true }, logLevel: "warn" });
  await capped.listen();
  try {
    const dani = await person("Dani", "http://localhost:5398");
    await dani.getByText("Limite do mês atingido").waitFor();
    await dani.getByRole("button", { name: "Compartilhar tela" }).click();
    await dani.getByRole("button", { name: "Escolher tela" }).click();
    await dani.getByText("O limite de tráfego do mês acabou").waitFor({ timeout: 20_000 });
    await dani.getByRole("button", { name: "Compartilhar tela" }).waitFor();
    console.log("  ok  com o teto atingido, compartilhar é recusado com aviso");
  } finally {
    await capped.close();
  }

  assert.deepEqual(problems, [], "erros de JavaScript nas páginas");
  console.log("\nTudo certo.");
} catch (e) {
  console.error("\nFalhou:", e, problems);
  if (shots) for (const [i, c] of browser.contexts().entries()) {
    await c.pages()[0]?.screenshot({ path: `${shots}/falha-${i}.png` }).catch(() => {});
  }
  process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
  process.exit();
}
