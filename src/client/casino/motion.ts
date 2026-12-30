import { gsap } from "gsap";
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import type { TableView } from "../../shared/protocol";
import { play } from "./sounds";

/*
 * As animações da mesa, com GSAP. Regras, por causa de quem joga e transmite ao mesmo tempo:
 * - só `transform` e `opacity`, com `will-change` posto no começo de cada animação e tirado no fim;
 * - com "reduzir movimento" tudo vira um fade de 150 ms;
 * - aba escondida pausa tudo e não acumula nada: o que muda escondido aparece parado, e o que
 *   estava no meio termina de uma vez quando a aba volta (quem foi jogar não volta para um replay).
 */

/** Com "reduzir movimento" ligado no sistema, nada se move: só aparece e some. */
let reduced = false;
gsap.matchMedia().add({ reduce: "(prefers-reduced-motion: reduce)", full: "(prefers-reduced-motion: no-preference)" }, (ctx) => {
  reduced = !!ctx.conditions?.reduce;
});

function syncVisibility() {
  if (document.hidden) {
    gsap.globalTimeline.pause();
    return;
  }
  // O que ficou no meio vai direto para o fim (cada um chama seu onComplete e limpa o que criou).
  // Uma chamada adiada que termina pode criar animações novas: elas também vão para o fim.
  for (let pass = 0; pass < 3; pass++) {
    const left = gsap.globalTimeline.getChildren(false, true, true);
    if (!left.length) break;
    for (const anim of left) anim.progress(1);
  }
  for (const layer of document.querySelectorAll("[data-fx]")) layer.replaceChildren();
  gsap.globalTimeline.resume();
}
document.addEventListener("visibilitychange", syncVisibility);
syncVisibility();

const FADE = 0.15;

/** Anima `el` e devolve o tween; `will-change` vale só enquanto ele roda, e as propriedades voltam ao CSS no fim. */
function move(el: Element, from: gsap.TweenVars, to: gsap.TweenVars) {
  const node = el as HTMLElement;
  node.style.willChange = "transform, opacity";
  return gsap.fromTo(node, from, {
    ...to,
    onComplete() {
      node.style.willChange = "";
      gsap.set(node, { clearProps: "transform,opacity" });
    },
  });
}

/** Aparece com um fade curto (o modo sem movimento). */
const fadeIn = (el: Element, delay = 0) => move(el, { opacity: 0 }, { opacity: 1, duration: FADE, delay, ease: "none" });

/** Centro de um elemento em coordenadas da página. */
function center(el: Element) {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/* Momentos ---------------------------------------------------------------------------------------- */

/**
 * Cartas saindo do sapato num arco até a mão, uma depois da outra. A carta voa de costas e
 * vira no caminho (menos a virada do dealer, que chega de costas).
 */
function deal(cards: { el: Element; down: boolean }[], shoe: Element | null) {
  /** Quando a última carta de cada mão (ou do dealer) pousa, em segundos a partir de agora. */
  const lands = new Map<Element, number>();
  if (!cards.length) return lands;
  // Lê todas as posições antes de escrever qualquer estilo: uma medição só, sem refazer o layout a cada carta.
  const from = shoe ? center(shoe) : null;
  const spots = cards.map(({ el }) => center(el));
  cards.forEach(({ el, down }, i) => {
    const delay = reduced ? 0 : i * 0.13;
    const group = el.closest("[data-hand], [data-dealer]");
    if (group) lands.set(group, delay + (reduced || !from ? FADE : 0.57));
    play("card", delay);
    if (reduced || !from) {
      fadeIn(el, delay);
      return;
    }
    const dx = from.x - spots[i]!.x;
    const dy = from.y - spots[i]!.y;
    // x anda rápido e y acelera no fim: os dois juntos desenham o arco.
    const node = el as HTMLElement;
    node.style.willChange = "transform, opacity";
    const tl = gsap.timeline({
      delay,
      onComplete() {
        node.style.willChange = "";
        gsap.set(node, { clearProps: "transform,opacity" });
      },
    });
    tl.fromTo(node, { x: dx, rotation: -28 + Math.random() * 8, scale: 0.8, opacity: 0 },
      { x: 0, rotation: 0, scale: 1, opacity: 1, duration: 0.42, ease: "power2.out" }, 0);
    tl.fromTo(node, { y: dy }, { y: 0, duration: 0.42, ease: "power2.in" }, 0);
    // Pousa com um pequeno assento.
    tl.to(node, { y: -3, duration: 0.07, ease: "power1.out" }).to(node, { y: 0, duration: 0.08, ease: "power1.in" });
    if (!down) {
      const inner = el.querySelector<HTMLElement>(".card-inner");
      if (inner) tl.add(flipTween(inner, 0.32), 0.1);
    }
  });
  return lands;
}

/** Giro da carta: de costas (180°) para de frente (0°). */
function flipTween(inner: HTMLElement, duration: number) {
  inner.style.willChange = "transform";
  return gsap.fromTo(inner, { rotateY: 180 }, {
    rotateY: 0, duration, ease: "power2.inOut",
    onComplete() {
      inner.style.willChange = "";
      gsap.set(inner, { clearProps: "transform" });
    },
  });
}

/** A carta virada do dealer é revelada. Devolve quando ela termina de virar, em segundos. */
function reveal(el: Element): number {
  play("card");
  const inner = el.querySelector<HTMLElement>(".card-inner");
  if (!inner) return 0;
  if (reduced) {
    fadeIn(inner);
    return FADE;
  }
  move(el, { y: 0 }, { y: -10, duration: 0.18, yoyo: true, repeat: 1, ease: "power1.out" });
  flipTween(inner, 0.5);
  return 0.5;
}

/** Tremor curto na mão que estourou. */
function shake(el: Element) {
  play("bust");
  if (reduced) return;
  const node = el as HTMLElement;
  node.style.willChange = "transform";
  gsap.to(node, {
    keyframes: { x: [0, -7, 6, -5, 4, -2, 0] }, duration: 0.42, ease: "none",
    onComplete() {
      node.style.willChange = "";
      gsap.set(node, { clearProps: "transform" });
    },
  });
}

/** Blackjack: um anel de ouro abre e as partículas se espalham a partir da mão. */
function sparkle(el: Element, layer: HTMLElement | null) {
  play("blackjack");
  if (reduced || !layer) {
    fadeIn(el);
    return;
  }
  const box = layer.getBoundingClientRect();
  const c = center(el);
  const x = c.x - box.left;
  const y = c.y - box.top;
  const ring = document.createElement("span");
  ring.className = "absolute size-24 -ml-12 -mt-12 rounded-full border-4 border-[#e3c47d] shadow-[0_0_24px_#e3c47d]";
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  layer.append(ring);
  gsap.fromTo(ring, { scale: 0.2, opacity: 1 }, { scale: 1.8, opacity: 0, duration: 0.7, ease: "power2.out", onComplete: () => ring.remove() });
  const colors = ["#e3c47d", "#f7f2e6", "#f1dca8", "#c8a45a"];
  for (let i = 0; i < 18; i++) {
    const dot = document.createElement("span");
    dot.className = "absolute rounded-full";
    const s = 3 + Math.random() * 4;
    Object.assign(dot.style, { left: `${x}px`, top: `${y}px`, width: `${s}px`, height: `${s}px`, background: colors[i % colors.length], willChange: "transform, opacity" });
    layer.append(dot);
    const angle = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
    const dist = 50 + Math.random() * 60;
    gsap.fromTo(dot, { x: 0, y: 0, opacity: 1 }, {
      x: Math.cos(angle) * dist, y: Math.sin(angle) * dist + 25, opacity: 0, duration: 0.8 + Math.random() * 0.3, ease: "power3.out",
      onComplete: () => dot.remove(),
    });
  }
  move(el, { scale: 1 }, { scale: 1.08, duration: 0.18, yoyo: true, repeat: 1, ease: "power2.out" });
}

/** Fichas da aposta caem e empilham na cadeira. */
function stack(el: Element) {
  play("chip");
  if (reduced) {
    fadeIn(el);
    return;
  }
  move(el, { y: -26, scale: 0.6, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: 0.35, ease: "back.out(2.2)" });
}

/** Algumas fichas voando de `from` para `to`: para quem ganhou (do dealer) ou para a banca (da cadeira). */
function fly(from: Element, to: Element, layer: HTMLElement | null, color: string) {
  play("chip", 0.1);
  if (reduced || !layer) return;
  const box = layer.getBoundingClientRect();
  const a = center(from);
  const b = center(to);
  for (let i = 0; i < 4; i++) {
    const chip = document.createElement("span");
    chip.className = "absolute size-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-dashed border-white/80 shadow-[0_2px_0_#000]";
    Object.assign(chip.style, { left: `${a.x - box.left}px`, top: `${a.y - box.top}px`, background: color, willChange: "transform, opacity" });
    layer.append(chip);
    gsap.timeline({ delay: 0.08 * i, onComplete: () => chip.remove() })
      .fromTo(chip, { opacity: 0 }, { opacity: 1, duration: 0.08 })
      .to(chip, { x: b.x - a.x, y: b.y - a.y - i * 3, duration: 0.5, ease: "power2.inOut" })
      .to(chip, { opacity: 0, duration: 0.15 });
  }
}

/** O selo "N seguidas 🔥" salta quando a sequência cresce. */
function pop(el: Element) {
  if (reduced) {
    fadeIn(el);
    return;
  }
  move(el, { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.45, ease: "back.out(3)" });
}

/* Comparação entre duas vistas da mesa ---------------------------------------------------------- */

/** Chave de cada carta na mesa, na ordem em que o dealer distribui: carta 1 de todos, carta 2 de todos... */
function cardsOf(view: TableView) {
  const out: { key: string; card: string | null; order: number }[] = [];
  view.seats.forEach((seat, s) => seat?.hands.forEach((hand, h) => hand.cards.forEach((c, i) => {
    out.push({ key: `s${s}-${h}-${i}`, card: `${c.r}${c.s}`, order: i * 100 + s * 10 + h });
  })));
  view.dealer.cards.forEach((c, i) => out.push({ key: `d-${i}`, card: c && `${c.r}${c.s}`, order: i * 100 + 99 }));
  return out.sort((a, b) => a.order - b.order);
}

/**
 * Dispara as animações quando a mesa muda, comparando com a vista anterior: só o que é novo
 * se move (carta nova, carta revelada, aposta feita, resultado novo, sequência maior).
 * A primeira vista, ao abrir a mesa, aparece parada.
 */
export function useTableMotion(root: RefObject<HTMLElement | null>, view: TableView | null) {
  const prev = useRef<TableView | null>(null);
  // Chamadas adiadas que ainda não rodaram. Cada uma sai daqui ao rodar: nada se acumula com as rodadas.
  const pending = useRef(new Set<gsap.core.Tween>());
  useLayoutEffect(() => {
    const el = root.current;
    // Ao fechar a mesa, para o que ainda está no ar (as animações miram só o que fica dentro dela).
    return () => {
      for (const call of pending.current) call.kill();
      pending.current.clear();
      if (el) gsap.killTweensOf([el, ...el.querySelectorAll("*")]);
    };
  }, []);
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = view;
    const el = root.current;
    // Aba escondida: a mesa só fica no estado novo, parada. Nada entra na fila para tocar depois.
    if (!before || !view || !el || document.hidden) return;
    animate(el, before, view, pending.current);
  }, [view]);
}

/** As animações de uma mudança da mesa, de `before` para `view`. */
function animate(el: HTMLElement, before: TableView, view: TableView, pending: Set<gsap.core.Tween>) {
  const q = (sel: string) => el.querySelector(`[${sel}]`);
  const layer = el.querySelector<HTMLElement>("[data-fx]");
  const newRound = before.round !== view.round;
  // A rodada acabou de ser paga: nenhum resultado aparece antes de o dealer terminar.
  const settling = view.phase === "settled" && before.phase !== "settled";
  /** Roda `fn` depois de `delay` segundos (na hora, se for 0). Pausa junto com a aba. */
  const later = (delay: number, fn: () => void) => {
    if (delay <= 0) return fn();
    const call = gsap.delayedCall(delay, () => {
      pending.delete(call);
      fn();
    });
    pending.add(call);
  };

  // Cartas: novas voam do sapato; a do dealer que era virada gira.
  const old = new Map(newRound ? [] : cardsOf(before).map((c) => [c.key, c.card]));
  const dealt: { el: Element; down: boolean }[] = [];
  const revealed: [Element, number][] = [];
  for (const { key, card } of cardsOf(view)) {
    const node = q(`data-card="${key}"`);
    if (!node) continue;
    const was = old.get(key);
    if (was === undefined || (was !== null && was !== card)) dealt.push({ el: node, down: card === null });
    else if (was === null && card !== null) revealed.push([node, reveal(node)]);
  }
  const lands = deal(dealt, q("data-shoe"));
  // A carta revelada também conta: o total do dealer espera ela terminar de virar.
  for (const [node, at] of revealed) {
    const group = node.closest("[data-hand], [data-dealer]");
    if (group) lands.set(group, Math.max(lands.get(group) ?? 0, at));
  }
  const landed = (group: Element | null) => (group && lands.get(group)) || 0;
  const last = Math.max(0, ...lands.values());
  // Totais e resultados só aparecem quando a última carta da mão pousa; no pagamento, todos
  // esperam a última carta do dealer, inclusive as mãos que não receberam carta nova.
  const show = (badge: Element, at: number) => {
    if (at > 0) move(badge, { opacity: 0 }, { opacity: 1, duration: 0.2, delay: at, ease: "none" });
  };
  const groups = settling ? [...el.querySelectorAll("[data-hand], [data-dealer]")] : [...lands.keys()];
  for (const group of groups) {
    for (const badge of group.querySelectorAll("[data-badge]")) show(badge, settling ? last : landed(group));
  }

  const dealer = q("data-dealer-cards");
  if (dealer && view.dealer.total !== null && view.dealer.total > 21 && !(before.dealer.total! > 21)) {
    later(last, () => shake(dealer));
  }

  view.seats.forEach((seat, s) => {
    if (!seat) return;
    const was = before.seats[s]?.account === seat.account ? before.seats[s] : null;
    const chips = q(`data-chips="${s}"`);
    // A aposta da rodada anterior fica na vista até a próxima: aposta nova é a que não havia ou a de outra rodada.
    if (seat.bet && (!was?.bet || newRound) && chips) stack(chips);
    // As laterais pagas aparecem com as cartas da mão (ou com o fim do dealer, se a rodada acabou na hora).
    const side = q(`data-side="${s}"`);
    if (side && seat.side && (!was?.side || newRound)) show(side, settling ? last : landed(q(`data-hand="${s}-0"`)));
    seat.hands.forEach((hand, h) => {
      const prevHand = newRound ? undefined : was?.hands[h];
      const node = q(`data-hand="${s}-${h}"`);
      if (!node) return;
      // Os resultados só existem no pagamento: tremor e brilho vêm junto com o selo, depois do dealer.
      if (hand.result && !prevHand?.result) {
        if (hand.result === "bust") later(last, () => shake(node));
        if (hand.result === "blackjack") later(last, () => sparkle(node, layer));
      }
      // Pagamento: fichas vêm do dealer para quem ganhou e vão para a banca de quem perdeu.
      if (hand.paid !== undefined && prevHand?.paid === undefined && chips && dealer) {
        if (hand.paid > hand.bet) later(last, () => fly(dealer, chips, layer, "#e3c47d"));
        else if (hand.paid === 0) later(last, () => fly(chips, dealer, layer, "#b8322a"));
      }
    });
    const streak = q(`data-streak="${s}"`);
    if (streak && seat.streak >= 2 && seat.streak > (was?.streak ?? 0)) later(last, () => pop(streak));
  });
}

/** Uma ficha jogada do botão até o campo da aposta (na barra de apostas). */
export function tossChip(from: Element, to: Element, color: string) {
  play("chip");
  if (reduced) return;
  const a = center(from);
  const b = center(to);
  const chip = document.createElement("span");
  chip.className = "pointer-events-none fixed z-50 size-6 -ml-3 -mt-3 rounded-full border-2 border-dashed border-white/80 shadow-[0_2px_0_#000]";
  Object.assign(chip.style, { left: `${a.x}px`, top: `${a.y}px`, background: color, willChange: "transform, opacity" });
  document.body.append(chip);
  const tl = gsap.timeline({ onComplete: () => chip.remove() });
  tl.to(chip, { x: b.x - a.x, duration: 0.34, ease: "power1.out" }, 0)
    .to(chip, { y: b.y - a.y, duration: 0.34, ease: "back.in(1.6)" }, 0)
    .to(chip, { scale: 0.6, opacity: 0, duration: 0.12 });
}

/**
 * Número que rola como um contador até o valor novo. Escreve direto no texto do elemento
 * (sem refazer o componente a cada quadro). Na primeira vez, aba escondida ou sem movimento, vai direto.
 */
export function useRolling<T extends HTMLElement>(value: number, format: (n: number) => string) {
  const ref = useRef<T>(null);
  const shown = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = shown.current;
    if (from === null || from === value || reduced || document.hidden) {
      shown.current = value;
      el.textContent = format(value);
      return;
    }
    const o = { n: from };
    const tween = gsap.to(o, {
      n: value, duration: Math.min(1.1, 0.45 + Math.abs(value - from) / 4000), ease: "power2.out",
      onUpdate() {
        shown.current = Math.round(o.n);
        el.textContent = format(shown.current);
      },
      onComplete() {
        shown.current = value;
        el.textContent = format(value);
      },
    });
    return () => tween.kill();
  }, [value]);
  return ref;
}
