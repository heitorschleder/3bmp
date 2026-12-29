import { desktop } from "../desktop";
import { useEffect, useState } from "preact/hooks";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { parseSettings, PRESETS, type CodecChoice, type Content, type Preset, type Settings } from "../quality";
import type { RoomClient } from "../room";

const CONTENT: { value: Content; label: string; hint: string }[] = [
  { value: "text", label: "Nitidez", hint: "código, texto, slides" },
  { value: "motion", label: "Fluidez", hint: "jogos, vídeo" },
];

export function ShareDialog({ room, open, onOpenChange }: { room: RoomClient; open: boolean; onOpenChange(open: boolean): void }) {
  const [s, setS] = useState<Settings>(() => parseSettings(localStorage.getItem("settings")));
  const live = room.sharing.value !== "off";
  const set = (change: Partial<Settings>) => setS({ ...s, ...change });

  useEffect(() => {
    if (open) setS(parseSettings(localStorage.getItem("settings")));
  }, [open]);

  const submit = (e: Event) => {
    e.preventDefault();
    localStorage.setItem("settings", JSON.stringify(s));
    // Sem await antes: o navegador só abre o seletor de tela dentro do clique.
    if (live) void room.updateShare(s);
    else void room.share(s);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <form onSubmit={submit} class="grid gap-6">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl tracking-wide">
              {live ? "Qualidade da transmissão" : "Compartilhar tela"}
            </DialogTitle>
            <DialogDescription>
              {live ? "A troca vale na hora, sem interromper quem está assistindo." : desktop ? "Depois você escolhe a tela ou a janela." : "Depois você escolhe a tela, janela ou aba."}
            </DialogDescription>
          </DialogHeader>

          <Choices legend="Qualidade" name="preset" value={s.preset} onChange={(v) => set({ preset: v as Preset })}
            options={(Object.keys(PRESETS) as Preset[]).map((p) => ({
              value: p, label: PRESETS[p].label, hint: `até ${String(PRESETS[p].bitrate / 1e6).replace(".", ",")} Mbps`,
            }))} />

          <Choices legend="O que priorizar se faltar internet ou processador" name="content" value={s.content}
            onChange={(v) => set({ content: v as Content })} options={CONTENT} />

          {!live && (
            <>
              <Check id="audio" checked={s.audio} onChange={(audio) => set({ audio })} label="Enviar o som"
                hint={desktop ? "Vai o som do computador inteiro." : "No Chrome e no Edge. Com a janela de um jogo, vai só o som do jogo."} />
              {s.audio && <AudioSource value={s.audioSource} onChange={(audioSource) => set({ audioSource })} />}
              <Collapsible className="grid gap-4">
                <CollapsibleTrigger asChild>
                  <Button type="button" variant="ghost" className="group -ml-3 w-fit">
                    Avançado
                    <ChevronDownIcon className="transition-transform group-data-[state=open]:rotate-180" />
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="grid gap-5">
                  <div class="grid gap-2">
                    <Label htmlFor="codec">Codec</Label>
                    <NativeSelect id="codec" value={s.codec} className="w-full"
                      onChange={(e) => set({ codec: e.currentTarget.value as CodecChoice })}>
                      <NativeSelectOption value="auto">Automático (o mais leve neste computador)</NativeSelectOption>
                      <NativeSelectOption value="H264">H.264</NativeSelectOption>
                      <NativeSelectOption value="VP9">VP9</NativeSelectOption>
                      <NativeSelectOption value="AV1">AV1</NativeSelectOption>
                    </NativeSelect>
                  </div>
                  <Check id="light" checked={s.light} onChange={(light) => set({ light })} label="Oferecer versão leve"
                    hint="Quem tem internet fraca pode escolher metade da resolução. Usa mais processador só enquanto alguém a escolhe." />
                </CollapsibleContent>
              </Collapsible>
            </>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button type="submit">{live ? "Aplicar" : "Escolher tela"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * De onde vem o som: da própria captura (guia ou sistema) ou de uma entrada de
 * áudio. A entrada contorna computadores que recusam o som do sistema e, com
 * um cabo virtual, permite mandar só o som do jogo.
 */
function AudioSource({ value, onChange }: { value: string; onChange(v: string): void }) {
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([]);
  // Até a primeira leitura terminar não se sabe se o botão de permissão é preciso; sem isso ele pisca.
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  const list = async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    // Sem permissão o navegador esconde os nomes; nesse caso a lista não serve.
    const named = all.filter((d) => d.kind === "audioinput" && d.label && d.deviceId !== "default" && d.deviceId !== "communications");
    // Entradas que trazem o som do computador primeiro; microfones por último.
    named.sort((a, b) => Number(isLoopback(b.label)) - Number(isLoopback(a.label)));
    setInputs(named);
    return named;
  };

  useEffect(() => {
    void list().finally(() => setLoaded(true));
  }, []);

  const allow = async () => {
    setError("");
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach((t) => t.stop());
      await list();
    } catch {
      setError("O navegador não liberou as entradas de áudio. Permita o microfone para este site e tente de novo.");
    }
  };

  const known = !value || inputs.some((d) => d.deviceId === value);
  return (
    <div class="-mt-3 grid gap-2 pl-7">
      <Label htmlFor="audio-source">De onde vem o som</Label>
      <NativeSelect id="audio-source" value={value} className="w-full"
        onChange={(e) => onChange(e.currentTarget.value)}>
        <NativeSelectOption value="">{desktop ? "Do computador (som do sistema)" : "Da guia ou da tela que eu escolher"}</NativeSelectOption>
        {inputs.map((d) => (
          <NativeSelectOption key={d.deviceId} value={d.deviceId}>
            {isLoopback(d.label) ? `${d.label}: som do computador` : `${d.label}: microfone, envia a sua voz`}
          </NativeSelectOption>
        ))}
        {!known && <NativeSelectOption value={value}>Entrada escolhida antes</NativeSelectOption>}
      </NativeSelect>
      {loaded && inputs.length === 0 ? (
        <Button type="button" variant="secondary" size="sm" className="w-fit" onClick={() => void allow()}>
          Usar uma entrada de áudio
        </Button>
      ) : null}
      <p class="text-xs text-muted-foreground">
        {error || "Microfones enviam a sua voz, não o jogo. Se o computador recusar o som do sistema, escolha Mixagem estéreo. Para mandar só o som do jogo, coloque a saída do jogo no CABLE Input (VB-Cable) e escolha CABLE Output aqui."}
      </p>
    </div>
  );
}

/** Entradas que gravam o que o computador toca, e não um microfone. */
const isLoopback = (label: string) => /mix|mixagem|est[ée]reo|stereo|cable|voicemeeter|loopback|what u hear|wave out/i.test(label);

function Choices({ legend, name, value, options, onChange }: {
  legend: string; name: string; value: string; onChange(v: string): void;
  options: { value: string; label: string; hint: string }[];
}) {
  return (
    <fieldset class="grid gap-2">
      <legend class="mb-2 text-sm font-medium">{legend}</legend>
      <RadioGroup name={name} value={value} onValueChange={onChange} className="grid grid-cols-2 gap-2">
        {options.map((o) => (
          <Label key={o.value} htmlFor={`${name}-${o.value}`}
            className="flex cursor-pointer items-start gap-3 rounded-md border p-3 font-normal hover:bg-accent has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent">
            <RadioGroupItem id={`${name}-${o.value}`} value={o.value} className="mt-0.5" />
            <span class="grid gap-0.5">
              <span>{o.label}</span>
              <span class="text-xs text-muted-foreground">{o.hint}</span>
            </span>
          </Label>
        ))}
      </RadioGroup>
    </fieldset>
  );
}

function Check({ id, checked, onChange, label, hint }: {
  id: string; checked: boolean; onChange(v: boolean): void; label: string; hint: string;
}) {
  return (
    <div class="flex items-start gap-3">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} className="mt-0.5" />
      <div class="grid gap-1">
        <Label htmlFor={id}>{label}</Label>
        <p class="text-xs text-muted-foreground">{hint}</p>
      </div>
    </div>
  );
}
