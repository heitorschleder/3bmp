import { effect, signal } from "@preact/signals";

/** A mesa do Cassino está aberta no centro? Lembrado entre visitas. */
export const casinoOpen = signal(localStorage.getItem("casinoOpen") === "1");
effect(() => localStorage.setItem("casinoOpen", casinoOpen.value ? "1" : "0"));

/** Cresce a cada clique na entrada Cassino: traz a mesa para a frente, mesmo que já esteja aberta. */
export const casinoAsked = signal(0);

export function openCasino() {
  casinoOpen.value = true;
  casinoAsked.value++;
}
