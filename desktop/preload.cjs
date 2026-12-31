// Ponte entre o site e o app (ver src/client/desktop.ts). Só existe dentro do app.
const { contextBridge, ipcRenderer } = require("electron");

const version = process.argv.find((a) => a.startsWith("--bmp-version="))?.split("=")[1] ?? "";

contextBridge.exposeInMainWorld("desktop", {
  version,
  setHotkey: (accelerator) => ipcRenderer.invoke("hotkey:set", accelerator),
  getAutoStart: () => ipcRenderer.invoke("autostart:get"),
  setAutoStart: (on) => ipcRenderer.invoke("autostart:set", on),
  pendingUpdate: () => ipcRenderer.invoke("update:pending"),
  installUpdate: () => ipcRenderer.invoke("update:install"),
  onUpdate: (listener) => {
    const handler = (_event, version) => listener(String(version));
    ipcRenderer.on("update:ready", handler);
    return () => ipcRenderer.off("update:ready", handler);
  },
  setTray: (state) => ipcRenderer.send("tray:state", {
    attention: Number(state?.attention) || 0, muted: typeof state?.muted === "boolean" ? state.muted : null,
  }),
  onHotkey: (listener) => {
    const handler = () => listener();
    ipcRenderer.on("hotkey:pressed", handler);
    return () => ipcRenderer.off("hotkey:pressed", handler);
  },
});
