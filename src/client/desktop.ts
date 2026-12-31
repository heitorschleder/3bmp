import { effect, signal } from "@preact/signals";
import { toast } from "sonner";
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
  /** Versão nova do app já baixada, se houver. Ausente antes da 1.3.0, como os dois abaixo. */
  pendingUpdate?(): Promise<string | null>;
  /** Fecha, instala e abre de novo. */
  installUpdate?(): Promise<boolean>;
  /** Chamado quando há versão nova pronta (e de novo a cada 4 horas, para quem disse "Depois"). */
  onUpdate?(listener: (version: string) => void): () => void;
}

export const desktop = (globalThis as { desktop?: DesktopBridge }).desktop ?? null;

/** Endereço fixo do instalador mais recente, publicado pelo GitHub Actions. */
export const DOWNLOAD_URL = "https://github.com/heitorschleder/3bmp/releases/latest/download/3BMP-Setup.exe";

/** Mostrar o convite para baixar: Windows, no navegador. */
export const offerDownload = !desktop && /Windows/.test(navigator.userAgent);

/** Situação do atalho global: sem app ou sem atalho, ligado, ou tecla já usada por outro programa. */
export const globalHotkey = signal<"off" | "on" | "taken">("off");

/** Pergunta se quer atualizar o app agora. "Depois" deixa tudo como está; a versão nova entra no próximo Sair. */
function offerUpdate(version: string) {
  toast(`Versão ${version} do app pronta`, {
    id: "app-update",
    description: "O 3BMP fecha e abre de novo já atualizado, em poucos segundos.",
    duration: Infinity,
    action: {
      label: "Atualizar agora",
      onClick: () => void desktop?.installUpdate?.().then((ok) => {
        if (!ok) toast.error("Não deu para atualizar agora. A versão nova entra quando você clicar em Sair na bandeja.");
      }),
    },
    cancel: { label: "Depois", onClick: () => {} },
  });
}

if (desktop?.onUpdate) {
  desktop.onUpdate(offerUpdate);
  // Baixada antes de o site abrir (ou recarregar): pergunta na hora.
  void desktop.pendingUpdate?.().then((version) => version && offerUpdate(version));
}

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
