import { effect, signal } from "@preact/signals";
import { accelerator } from "./accelerator";
import { muteHotkey } from "./people";

/** O que o app para Windows (Electron, pasta desktop/) oferece ao site. Ausente no navegador. */
interface DesktopBridge {
  version: string;
  /** Registra o atalho no sistema (funciona com o jogo em foco). Devolve se conseguiu. */
  setHotkey(accelerator: string | null): Promise<boolean>;
  /** Chamado a cada toque no atalho global. Devolve a função que para de ouvir. */
  onHotkey(listener: () => void): () => void;
  /** Abrir junto com o Windows. Ausente nas versões do app anteriores à 1.1.0. */
  getAutoStart?(): Promise<boolean>;
  setAutoStart?(on: boolean): Promise<boolean>;
  /**
   * O que a bandeja do sistema mostra: quantas mensagens chamam a pessoa (bolinha no ícone) e o microfone
   * (null fora da voz). O "Mutar" do menu da bandeja chega como um toque no atalho. Ausente antes da 1.2.0.
   */
  setTray?(state: { attention: number; muted: boolean | null }): void;
}

export const desktop = (globalThis as { desktop?: DesktopBridge }).desktop ?? null;

/** Endereço fixo do instalador mais recente, publicado pelo GitHub Actions. */
export const DOWNLOAD_URL = "https://github.com/heitorschleder/3bmp/releases/latest/download/3BMP-Setup.exe";

/** Mostrar o convite para baixar: Windows, no navegador. */
export const offerDownload = !desktop && /Windows/.test(navigator.userAgent);

/** Situação do atalho global: sem app ou sem atalho, ligado, ou tecla já usada por outro programa. */
export const globalHotkey = signal<"off" | "on" | "taken">("off");

if (desktop) {
  effect(() => {
    const key = muteHotkey.value;
    const acc = key ? accelerator(key) : null;
    void desktop.setHotkey(acc).then(
      (ok) => (globalHotkey.value = !acc ? "off" : ok ? "on" : "taken"),
      () => (globalHotkey.value = acc ? "taken" : "off"),
    );
  });
}
