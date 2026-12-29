// 3BMP para Windows: uma janela que abre o site publicado, com o que o
// navegador não oferece: seletor de tela, atalho global do microfone e
// nada de freio com a janela minimizada.
const { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen, session, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { autoUpdater } = require("electron-updater");

const SITE = process.env.BMP_URL || "https://3bmp.afonsoschleder.com";
const ORIGIN = new URL(SITE).origin;
/** Permissões que o site usa: microfone e tela, área de transferência, notificações e tela cheia. */
const ALLOWED = new Set([
  "media", "display-capture", "clipboard-sanitized-write", "clipboard-read", "notifications", "fullscreen", "speaker-selection",
]);

/** @type {BrowserWindow | null} */
let win = null;
/** @type {BrowserWindow | null} */
let picker = null;
/** Atalho do microfone registrado no sistema agora. */
let hotkey = null;
/** Aberto pelo Windows ao ligar o computador: começa minimizado, sem tomar a tela. */
const AT_LOGIN = "--ao-ligar";
const startedAtLogin = process.argv.includes(AT_LOGIN);

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId("com.afonsoschleder.3bmp");

const fromSite = (url) => {
  try {
    return new URL(url).origin === ORIGIN;
  } catch {
    return false;
  }
};
const openOutside = (url) => /^https?:\/\//.test(url) && void shell.openExternal(url);

/* Janela ---------------------------------------------------------------------------------- */

const boundsFile = () => path.join(app.getPath("userData"), "janela.json");

function savedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    // Só reaproveita se ainda cair numa tela ligada (o monitor pode ter sido desconectado).
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y);
    return visible ? b : null;
  } catch {
    return null;
  }
}

function createWindow() {
  const saved = savedBounds();
  win = new BrowserWindow({
    width: 1280, height: 800,
    ...(saved && { x: saved.x, y: saved.y, width: saved.width, height: saved.height }),
    minWidth: 800, minHeight: 560,
    title: "3BMP", backgroundColor: "#111111", icon: path.join(__dirname, "build/icon.png"),
    autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true, sandbox: true, spellcheck: false,
      // A voz, o medidor de fala e o tempo de inatividade continuam com a janela minimizada atrás do jogo.
      backgroundThrottling: false,
      additionalArguments: [`--bmp-version=${app.getVersion()}`],
    },
  });
  win.removeMenu();
  if (saved?.maximized) win.maximize();
  win.once("ready-to-show", () => (startedAtLogin ? win?.minimize() : win?.show()));
  win.on("close", () => {
    if (!win) return;
    try {
      fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch {
      // Sem onde gravar: abre no tamanho padrão da próxima vez.
    }
  });
  win.on("closed", () => (win = null));

  const contents = win.webContents;
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  contents.on("will-navigate", (event, url) => {
    if (fromSite(url)) return;
    event.preventDefault();
    openOutside(url);
  });
  contents.on("did-fail-load", (_event, code, _description, url, mainFrame) => {
    // -3 é navegação cancelada (normal); o resto é sem internet ou site fora do ar.
    if (mainFrame && code !== -3 && fromSite(url)) void contents.loadURL(offlinePage());
  });
  void win.loadURL(SITE);
}

/** Página de sem conexão, que tenta de novo sozinha. */
function offlinePage() {
  const html = `<!doctype html><meta charset="utf-8"><title>3BMP</title>
<body style="margin:0;display:grid;place-items:center;height:100vh;background:#111;color:#eee;font:16px system-ui">
<div style="text-align:center;display:grid;gap:12px">
<p style="font-size:20px;margin:0">Sem conexão com o 3BMP</p>
<p style="margin:0;color:#999">Confira a internet. Tentando de novo em alguns segundos…</p>
<a href="${SITE}" style="color:#eee">Tentar agora</a></div>
<script>setTimeout(() => location.href = ${JSON.stringify(SITE)}, 5000)</script>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/* Permissões e captura de tela ------------------------------------------------------------- */

function setUpSession() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(ALLOWED.has(permission) && fromSite(details.requestingUrl || contents.getURL())));
  ses.setPermissionCheckHandler((_contents, permission, origin) => ALLOWED.has(permission) && fromSite(origin));

  // O Electron não tem o seletor do Chrome: o pedido de captura abre o nosso.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    if (!fromSite(request.securityOrigin || request.frame?.url || "") || picker) return callback({});
    try {
      const sources = (await desktopCapturer.getSources({
        types: ["screen", "window"], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: true,
      })).filter((s) => s.id !== win?.getMediaSourceId());
      const id = await pick(sources, request.audioRequested);
      const source = sources.find((s) => s.id === id);
      if (!source) return callback({});
      // "loopback" é o som do computador inteiro (só no Windows). O site pede restrictOwnAudio para
      // tirar dele o que o próprio 3BMP toca, como as vozes do canal.
      callback({ video: source, ...(request.audioRequested && process.platform === "win32" ? { audio: "loopback" } : {}) });
    } catch (e) {
      console.error("captura", e);
      callback({});
    }
  }, { useSystemPicker: false });
}

/** Abre o seletor e devolve o id escolhido, ou null se a pessoa cancelar. */
function pick(sources, audio) {
  return new Promise((resolve) => {
    const payload = {
      audio: audio && process.platform === "win32",
      sources: sources.map((s) => ({
        id: s.id, name: s.name, screen: s.id.startsWith("screen:"),
        thumbnail: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
      })),
    };
    const own = new BrowserWindow({
      parent: win ?? undefined, modal: !!win, width: 820, height: 600, minWidth: 520, minHeight: 400,
      title: "Escolher o que compartilhar", backgroundColor: "#111111", autoHideMenuBar: true, show: false,
      minimizable: false, maximizable: false, icon: path.join(__dirname, "build/icon.png"),
      webPreferences: { preload: path.join(__dirname, "picker-preload.cjs"), contextIsolation: true, sandbox: true },
    });
    picker = own;
    own.removeMenu();
    let chosen = null;
    const isPicker = (event) => event.sender === own.webContents;
    ipcMain.handle("picker:sources", (event) => (isPicker(event) ? payload : null));
    ipcMain.handle("picker:choose", (event, id) => {
      if (!isPicker(event)) return;
      chosen = typeof id === "string" && payload.sources.some((s) => s.id === id) ? id : null;
      own.close();
    });
    own.on("closed", () => {
      ipcMain.removeHandler("picker:sources");
      ipcMain.removeHandler("picker:choose");
      picker = null;
      resolve(chosen);
    });
    own.once("ready-to-show", () => own.show());
    void own.loadFile(path.join(__dirname, "picker.html"));
  });
}

/* Atalho global do microfone ---------------------------------------------------------------- */

ipcMain.handle("hotkey:set", (event, accelerator) => {
  if (!win || event.sender !== win.webContents || !fromSite(event.senderFrame?.url ?? "")) return false;
  if (hotkey) globalShortcut.unregister(hotkey);
  hotkey = null;
  if (typeof accelerator !== "string" || !accelerator || accelerator.length > 60) return true;
  try {
    if (!globalShortcut.register(accelerator, () => win?.webContents.send("hotkey:pressed"))) return false;
  } catch {
    return false;
  }
  hotkey = accelerator;
  return true;
});

/* Abrir junto com o Windows ----------------------------------------------------------------- */

// Só o app instalado se registra; rodando do código (npm start) a opção fica só na memória,
// para não pôr o Electron de desenvolvimento na inicialização de ninguém.
const canAutoStart = app.isPackaged && process.platform === "win32";
let devAutoStart = false;
const autoStart = () => (canAutoStart ? app.getLoginItemSettings({ args: [AT_LOGIN] }).openAtLogin : devAutoStart);
function setAutoStart(on) {
  if (canAutoStart) app.setLoginItemSettings({ openAtLogin: on, args: [AT_LOGIN] });
  else devAutoStart = on;
}

/** Na primeira vez que esta versão roda, liga o abrir com o Windows (padrão). Depois vale a escolha da pessoa. */
function autoStartByDefault() {
  const file = path.join(app.getPath("userData"), "inicializacao.json");
  if (fs.existsSync(file)) return;
  setAutoStart(true);
  try {
    fs.writeFileSync(file, JSON.stringify({ padrao: true }));
  } catch {
    // Sem onde gravar: tenta ligar de novo na próxima vez, o que não muda nada.
  }
}

const fromMainWindow = (event) => !!win && event.sender === win.webContents && fromSite(event.senderFrame?.url ?? "");
ipcMain.handle("autostart:get", (event) => (fromMainWindow(event) ? autoStart() : false));
ipcMain.handle("autostart:set", (event, on) => {
  if (!fromMainWindow(event) || typeof on !== "boolean") return autoStart();
  setAutoStart(on);
  return autoStart();
});

/* Ciclo de vida -------------------------------------------------------------------------- */

app.on("second-instance", () => {
  if (!win) return createWindow();
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  if (canAutoStart) autoStartByDefault();
  setUpSession();
  createWindow();
  // A casca quase não muda (o site atualiza sozinho), mas quando mudar, instala ao fechar.
  if (app.isPackaged) autoUpdater.checkForUpdatesAndNotify().catch((e) => console.error("atualização", e));
});

app.on("will-quit", () => globalShortcut.unregisterAll());
app.on("window-all-closed", () => app.quit());
