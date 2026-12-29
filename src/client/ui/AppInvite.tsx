import { DownloadIcon } from "lucide-react";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DOWNLOAD_URL, desktop } from "../desktop";

const SEEN = "appInviteSeen";

/** Ícone do 3BMP no rodapé. No navegador de computador, chama para baixar o app; dentro do app, é só o ícone. */
export function AppInvite() {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN) === "1");
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const icon = <img src="/icon-64.png" alt="3BMP" width={64} height={64} class="size-8" />;

  useEffect(() => () => clearTimeout(closing.current), []);
  if (desktop || !matchMedia("(pointer: fine)").matches) return <div class="shrink-0 max-sm:hidden">{icon}</div>;

  const show = (on: boolean) => {
    clearTimeout(closing.current);
    if (!on) {
      // Um respiro para o mouse ir do ícone até o aviso sem ele fechar no caminho.
      closing.current = setTimeout(() => setOpen(false), 200);
      return;
    }
    setOpen(true);
    if (!seen) {
      localStorage.setItem(SEEN, "1");
      setSeen(true);
    }
  };
  const hover = { onMouseEnter: () => show(true), onMouseLeave: () => show(false) };

  return (
    <div class="flex shrink-0 items-center gap-2 max-sm:hidden">
      <Popover open={open} onOpenChange={show}>
        <PopoverTrigger asChild>
          <button type="button" {...hover} aria-label="Baixar o app do 3BMP"
            class={`rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${seen ? "" : "app-invite-shake"}`}>
            {icon}
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={10} className="w-80 space-y-3" {...hover}
          onOpenAutoFocus={(e: Event) => e.preventDefault()}>
          <p class="font-medium">Hey, galhofinha!</p>
          <p class="text-sm text-muted-foreground">
            Estamos na fase beta do nosso aplicativo. Por enquanto ele funciona apenas no Ruindows: baixe e execute.
          </p>
          <p class="text-sm text-muted-foreground">
            Como não é um aplicativo assinado, o Windows pode reclamar que não é seguro. Bom… não é mesmo, mas pode
            baixar e executar clicando em <strong class="text-foreground">Mais informações</strong> e depois
            em <strong class="text-foreground">Executar assim mesmo</strong>.
          </p>
          <Button asChild className="w-full">
            <a href={DOWNLOAD_URL}><DownloadIcon />Baixar para Windows</a>
          </Button>
        </PopoverContent>
      </Popover>
      {!seen && (
        <span aria-hidden class="app-invite-bubble relative rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground">
          Hey, tenho uma mensagem pro galhofinha!
        </span>
      )}
    </div>
  );
}
