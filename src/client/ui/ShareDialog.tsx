import { useEffect, useRef, useState } from "preact/hooks";
import { parseSettings, PRESETS, type CodecChoice, type Preset, type Settings } from "../quality";
import type { RoomClient } from "../room";

export function ShareDialog({ room, onClose }: { room: RoomClient; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [s, setS] = useState<Settings>(() => parseSettings(localStorage.getItem("settings")));
  const live = room.sharing.value !== "off";
  const set = (change: Partial<Settings>) => setS({ ...s, ...change });

  useEffect(() => ref.current?.showModal(), []);

  const submit = (e: Event) => {
    e.preventDefault();
    localStorage.setItem("settings", JSON.stringify(s));
    // Sem await antes: o navegador só abre o seletor de tela dentro do clique.
    if (live) void room.updateShare(s);
    else void room.share(s);
    onClose();
  };

  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-labelledby="share-title">
      <form onSubmit={submit}>
        <h2 id="share-title">{live ? "Qualidade da transmissão" : "Compartilhar tela"}</h2>

        <fieldset class="choices">
          <legend>Qualidade</legend>
          {(Object.keys(PRESETS) as Preset[]).map((p) => (
            <label key={p}>
              <input type="radio" name="preset" checked={s.preset === p} onChange={() => set({ preset: p })} />
              <span>{PRESETS[p].label}<small>até {String(PRESETS[p].bitrate / 1e6).replace(".", ",")} Mbps</small></span>
            </label>
          ))}
        </fieldset>

        <fieldset class="choices">
          <legend>O que priorizar se faltar internet ou processador</legend>
          <label>
            <input type="radio" name="content" checked={s.content === "text"} onChange={() => set({ content: "text" })} />
            <span>Nitidez<small>código, texto, slides</small></span>
          </label>
          <label>
            <input type="radio" name="content" checked={s.content === "motion"} onChange={() => set({ content: "motion" })} />
            <span>Fluidez<small>jogos, vídeo</small></span>
          </label>
        </fieldset>

        {!live && (
          <>
            <label class="check">
              <input type="checkbox" checked={s.audio} onChange={(e) => set({ audio: e.currentTarget.checked })} />
              <span>Enviar o som<small>No Chrome e no Edge dá para enviar o som de uma aba. O som do sistema depende do computador.</small></span>
            </label>
            <details>
              <summary>Avançado</summary>
              <label class="field">
                Codec
                <select value={s.codec} onChange={(e) => set({ codec: e.currentTarget.value as CodecChoice })}>
                  <option value="auto">Automático (o mais leve neste computador)</option>
                  <option value="H264">H.264</option>
                  <option value="VP9">VP9</option>
                  <option value="AV1">AV1</option>
                </select>
              </label>
              <label class="check">
                <input type="checkbox" checked={s.light} onChange={(e) => set({ light: e.currentTarget.checked })} />
                <span>Oferecer versão leve<small>Quem tem internet fraca pode escolher metade da resolução. Usa mais processador só enquanto alguém a escolhe.</small></span>
              </label>
            </details>
          </>
        )}

        <div class="actions">
          <button type="button" onClick={onClose}>Cancelar</button>
          <button class="primary">{live ? "Aplicar" : "Escolher tela"}</button>
        </div>
      </form>
    </dialog>
  );
}
