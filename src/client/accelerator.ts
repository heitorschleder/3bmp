import type { Hotkey } from "./people";

const KEYS: Record<string, string> = {
  Space: "Space", Enter: "Enter", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Insert: "Insert",
  Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Escape: "Escape",
  ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right",
  Minus: "-", Equal: "=", BracketLeft: "[", BracketRight: "]", Backslash: "\\", Semicolon: ";", Quote: "'",
  Comma: ",", Period: ".", Slash: "/", Backquote: "`", ScrollLock: "Scrolllock", PrintScreen: "PrintScreen",
  NumpadAdd: "numadd", NumpadSubtract: "numsub", NumpadMultiply: "nummult", NumpadDivide: "numdiv", NumpadDecimal: "numdec",
};

/** Converte o atalho guardado pelo site no formato do Electron ("Control+Shift+M"). Null se a tecla não existir lá. */
export function accelerator(k: Hotkey): string | null {
  const key = /^Key[A-Z]$/.test(k.code) ? k.code.slice(3)
    : /^Digit\d$/.test(k.code) ? k.code.slice(5)
    : /^F([1-9]|1\d|2[0-4])$/.test(k.code) ? k.code
    : /^Numpad\d$/.test(k.code) ? `num${k.code.slice(6)}`
    : KEYS[k.code];
  if (!key) return null;
  return [k.ctrl && "Control", k.alt && "Alt", k.shift && "Shift", k.meta && "Super", key].filter(Boolean).join("+");
}
