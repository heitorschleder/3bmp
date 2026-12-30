import { sounds } from "../people";

/*
 * Sons da mesa, gerados na hora com WebAudio (sem arquivos): carta, ficha, blackjack e estouro.
 * Respeitam o mesmo "sons" ligado ou desligado da sala.
 */

export type CasinoSound = "card" | "chip" | "blackjack" | "bust";

let ctx: AudioContext | null = null;
let noise: AudioBuffer | null = null;

// O navegador só deixa tocar depois de um gesto: o AudioContext nasce no primeiro clique ou tecla.
const wake = () => {
  if (!sounds.value) return;
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch {
    // Sem áudio disponível: fica em silêncio.
  }
};
addEventListener("pointerdown", wake, { capture: true, passive: true });
addEventListener("keydown", wake, { capture: true, passive: true });

/** Ruído branco de 0,2 s, criado uma vez e reaproveitado. */
function noiseOf(c: AudioContext) {
  if (noise) return noise;
  noise = c.createBuffer(1, Math.floor(c.sampleRate * 0.2), c.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return noise;
}

/** Envelope curto: sobe em `attack` e morre em `decay` segundos. */
function env(c: AudioContext, t: number, level: number, attack: number, decay: number) {
  const g = c.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(level, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  g.connect(c.destination);
  return g;
}

function tone(c: AudioContext, t: number, type: OscillatorType, freq: number, level: number, decay: number) {
  const osc = c.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  osc.connect(env(c, t, level, 0.004, decay));
  osc.start(t);
  osc.stop(t + decay + 0.02);
  return osc;
}

function burst(c: AudioContext, t: number, filter: BiquadFilterType, freq: number, level: number, decay: number) {
  const src = c.createBufferSource();
  src.buffer = noiseOf(c);
  const f = c.createBiquadFilter();
  f.type = filter;
  f.frequency.value = freq;
  f.Q.value = 0.9;
  src.connect(f).connect(env(c, t, level, 0.003, decay));
  src.start(t);
  src.stop(t + decay + 0.02);
}

const SOUNDS: Record<CasinoSound, (c: AudioContext, t: number) => void> = {
  // Carta deslizando no feltro: um sopro agudo e seco.
  card: (c, t) => {
    burst(c, t, "bandpass", 2600 + Math.random() * 900, 0.22, 0.06);
  },
  // Fichas batendo: dois estalos de cerâmica, um logo depois do outro.
  chip: (c, t) => {
    for (const [at, f] of [[0, 3300], [0.045, 2700]] as const) {
      tone(c, t + at, "triangle", f + Math.random() * 200, 0.07, 0.05);
      burst(c, t + at, "highpass", 5000, 0.08, 0.025);
    }
  },
  // Blackjack: arpejo de sino subindo (Dó, Mi, Sol, Dó).
  blackjack: (c, t) => {
    [1046.5, 1318.5, 1568, 2093].forEach((f, i) => {
      tone(c, t + i * 0.075, "triangle", f, 0.1, 0.45);
      tone(c, t + i * 0.075, "sine", f * 2.01, 0.025, 0.3);
    });
  },
  // Estouro: um baque grave que despenca.
  bust: (c, t) => {
    const osc = tone(c, t, "sine", 150, 0.3, 0.35);
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.3);
    burst(c, t, "lowpass", 420, 0.25, 0.12);
  },
};

/** Toca um som da mesa daqui a `delay` segundos. Em silêncio se os sons estão desligados ou ainda não houve gesto. */
export function play(kind: CasinoSound, delay = 0) {
  if (!sounds.value || !ctx || ctx.state !== "running" || document.hidden) return;
  try {
    SOUNDS[kind](ctx, ctx.currentTime + 0.01 + delay);
    (globalThis as { casinoSounds?: string[] }).casinoSounds?.push(kind);
  } catch {
    // Sem áudio disponível: fica em silêncio.
  }
}
