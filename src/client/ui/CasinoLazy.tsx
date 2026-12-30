import { lazy, Suspense } from "preact/compat";
import type { RoomClient } from "../room";

/** A mesa só é baixada quando alguém abre o Cassino: quem não joga não paga por ela. */
const Table = lazy(() => import("../casino/Table").catch(() => ({ default: Failed })));

function Failed(_: { room: RoomClient }) {
  return <p role="alert" class="p-4">Não foi possível abrir a mesa. Verifique a internet e recarregue a página.</p>;
}

export function CasinoLazy({ room }: { room: RoomClient }) {
  return (
    <Suspense fallback={<p class="p-4 text-muted-foreground">Abrindo a mesa…</p>}>
      <Table room={room} />
    </Suspense>
  );
}
