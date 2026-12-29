import { signal } from "@preact/signals";
import { AVATAR_MAX, type Peer } from "../shared/protocol";

/* Sons de entrada e saída ---------------------------------------------------------------- */

/** Tocar sons quando alguém entra ou sai (fica salvo no navegador). */
export const sounds = signal(localStorage.getItem("sounds") !== "0");
export function setSounds(on: boolean) {
  sounds.value = on;
  localStorage.setItem("sounds", on ? "1" : "0");
}

let ctx: AudioContext | null = null;

/** Duas notas curtas: subindo quando alguém entra, descendo quando sai. Gerado na hora, sem arquivo. */
export function chime(kind: "join" | "leave") {
  if (!sounds.value) return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const notes = kind === "join" ? [587.33, 880] : [659.25, 440];
    const start = ctx.currentTime + 0.02;
    notes.forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      const t = start + i * 0.11;
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.12, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.25);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t);
      osc.stop(t + 0.26);
    });
    (globalThis as { chimes?: string[] }).chimes?.push(kind);
  } catch {
    // Sem áudio disponível: fica em silêncio.
  }
}

/**
 * Clique curto de quem se muta ou desmuta, só para a própria pessoa: duas batidas graves e secas,
 * descendo ao mutar e subindo ao desmutar (diferente das notas de entrada e saída).
 */
export function muteClick(muted: boolean) {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const c = ctx;
    const notes = muted ? [440, 293.66] : [293.66, 440];
    const start = c.currentTime + 0.01;
    notes.forEach((freq, i) => {
      const t = start + i * 0.07;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.18, t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      osc.connect(gain).connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.1);
    });
    (globalThis as { chimes?: string[] }).chimes?.push(muted ? "mute" : "unmute");
  } catch {
    // Sem áudio disponível: fica em silêncio.
  }
}

/**
 * Som de quando alguém marca você: um "plim-plim" agudo de sino, diferente dos de entrada,
 * saída e da trombeta. Toca mesmo com os sons de entrada e saída desligados.
 */
export function ping() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const c = ctx;
    const start = c.currentTime + 0.02;
    for (const [freq, at] of [[1318.51, 0], [1760, 0.13], [2093, 0.26]] as const) {
      const t = start + at;
      // Fundamental e um harmônico mais fraco dão o timbre de sino.
      for (const [mult, level] of [[1, 0.13], [2.76, 0.03]] as const) {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = "sine";
        osc.frequency.value = freq * mult;
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(level, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        osc.connect(gain).connect(c.destination);
        osc.start(t);
        osc.stop(t + 0.52);
      }
    }
    (globalThis as { chimes?: string[] }).chimes?.push("mention");
  } catch {
    // Sem áudio disponível: fica em silêncio.
  }
}

/**
 * Toque de trombeta para um aviso novo: três notas curtas e uma longa, em
 * dente de serra filtrado (o som de metal), com vibrato no fim.
 */
export function fanfare() {
  if (!sounds.value) return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
    const c = ctx;
    const out = c.createGain();
    out.gain.value = 0.16;
    out.connect(c.destination);
    // G4, C5, E5 rápidas e G5 longa.
    const notes: [number, number, number][] = [[392, 0, 0.12], [523.25, 0.14, 0.12], [659.25, 0.28, 0.12], [783.99, 0.42, 0.7]];
    const start = c.currentTime + 0.03;
    for (const [freq, at, len] of notes) {
      const t = start + at;
      const osc = c.createOscillator();
      const brass = c.createBiquadFilter();
      const env = c.createGain();
      osc.type = "sawtooth";
      osc.frequency.value = freq;
      brass.type = "lowpass";
      brass.Q.value = 2;
      // O brilho abre no ataque, como no sopro de um metal.
      brass.frequency.setValueAtTime(freq * 1.5, t);
      brass.frequency.linearRampToValueAtTime(freq * 5, t + 0.05);
      brass.frequency.linearRampToValueAtTime(freq * 3, t + len);
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(1, t + 0.03);
      env.gain.setValueAtTime(0.85, t + len - 0.05);
      env.gain.linearRampToValueAtTime(0, t + len);
      if (len > 0.3) {
        const vibrato = c.createOscillator();
        const depth = c.createGain();
        vibrato.frequency.value = 5.5;
        depth.gain.setValueAtTime(0, t);
        depth.gain.linearRampToValueAtTime(freq * 0.012, t + len);
        vibrato.connect(depth).connect(osc.frequency);
        vibrato.start(t);
        vibrato.stop(t + len);
      }
      osc.connect(brass).connect(env).connect(out);
      osc.start(t);
      osc.stop(t + len + 0.02);
    }
    (globalThis as { chimes?: string[] }).chimes?.push("fanfare");
  } catch {
    // Sem áudio disponível: fica em silêncio.
  }
}

/**
 * Quem entrou ou saiu entre dois estados da sala: na sala inteira e no meu
 * canal de voz. Sair do canal para outro conta como saída.
 */
export function arrivals(before: Peer[], after: Peer[], me: string): "join" | "leave" | null {
  const was = new Map(before.map((p) => [p.id, p]));
  const is = new Map(after.map((p) => [p.id, p]));
  const myBefore = was.get(me)?.voice?.channel ?? null;
  const myAfter = is.get(me)?.voice?.channel ?? null;
  let joined = false;
  let left = false;
  for (const p of after) if (p.id !== me && !was.has(p.id)) joined = true;
  for (const p of before) if (p.id !== me && !is.has(p.id)) left = true;
  if (myAfter && myBefore === myAfter) {
    for (const p of after) {
      if (p.id === me || p.voice?.channel !== myAfter) continue;
      if (was.get(p.id)?.voice?.channel !== myAfter) joined = true;
    }
    for (const p of before) {
      if (p.id === me || p.voice?.channel !== myAfter) continue;
      if (is.get(p.id)?.voice?.channel !== myAfter) left = true;
    }
  } else if (myAfter) {
    joined = true;
  } else if (myBefore) {
    left = true;
  }
  return joined ? "join" : left ? "leave" : null;
}

/* Atalho do microfone --------------------------------------------------------------------- */

export interface Hotkey {
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
}

const MODIFIERS = ["Control", "Alt", "Shift", "Meta", "OS"];

export const muteHotkey = signal<Hotkey | null>(readHotkey());

function readHotkey(): Hotkey | null {
  try {
    const v = JSON.parse(localStorage.getItem("muteHotkey") ?? "null");
    return v && typeof v.code === "string" ? v : null;
  } catch {
    return null;
  }
}

export function setMuteHotkey(key: Hotkey | null) {
  muteHotkey.value = key;
  if (key) localStorage.setItem("muteHotkey", JSON.stringify(key));
  else localStorage.removeItem("muteHotkey");
}

/** A tecla pressionada, ou null se for só um modificador (Ctrl, Shift…). */
export function hotkeyFrom(e: KeyboardEvent): Hotkey | null {
  if (MODIFIERS.includes(e.key)) return null;
  return { code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: e.metaKey };
}

export const sameHotkey = (a: Hotkey, b: Hotkey) =>
  a.code === b.code && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta;

/** Nome legível, como "Ctrl + M" ou "F8". Usa a posição da tecla, então não muda com o layout do teclado. */
export function hotkeyLabel(k: Hotkey) {
  const key = k.code
    .replace(/^Key/, "").replace(/^Digit/, "").replace(/^Numpad/, "Num ")
    .replace("Backquote", "'").replace("Minus", "-").replace("Equal", "=").replace("Space", "Espaço")
    .replace("BracketLeft", "[").replace("BracketRight", "]").replace("Semicolon", "Ç").replace("Backslash", "\\")
    .replace("Comma", ",").replace("Period", ".").replace("Slash", ";").replace("Quote", "~")
    .replace("ArrowUp", "↑").replace("ArrowDown", "↓").replace("ArrowLeft", "←").replace("ArrowRight", "→");
  return [k.ctrl && "Ctrl", k.alt && "Alt", k.shift && "Shift", k.meta && "⌘", key].filter(Boolean).join(" + ");
}

/** Teclas que, sozinhas, atrapalhariam quem está digitando. */
export const typingKey = (k: Hotkey) =>
  !k.ctrl && !k.alt && !k.meta && !/^F\d+$/.test(k.code) && !["Pause", "ScrollLock", "Insert"].includes(k.code);

/* Foto de perfil -------------------------------------------------------------------------- */

const AVATAR_SIDE = 160;

/** Corta no centro em quadrado e reduz. GIFs pequenos vão como estão, para continuarem animados. */
export async function prepareAvatar(file: File): Promise<Blob> {
  if (file.type === "image/gif" && file.size <= AVATAR_MAX) return file;
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("Não foi possível abrir essa imagem.");
  });
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = new OffscreenCanvas(AVATAR_SIDE, AVATAR_SIDE);
  const g = canvas.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  bitmap.close();
  let blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.85 });
  if (blob.type !== "image/webp") blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 });
  return blob;
}

export const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(r.result as string);
    r.onerror = () => fail(r.error);
    r.readAsDataURL(blob);
  });
