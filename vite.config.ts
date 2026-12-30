import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, type Plugin } from "vite";

const SFU_PORT = Number(process.env.SFU_PORT) || 8790;
/** Código de convite local. Troque com DEV_ROOM_PASSWORD ao expor o servidor (por exemplo, num túnel). */
const LOCAL_PASSWORD = process.env.DEV_ROOM_PASSWORD || "3bmp";
/** Usuário que vira Admin no servidor local. */
const LOCAL_ADMIN = process.env.ADMIN_USERNAME || "admin";

/** SFU local em Node, para desenvolver sem conta na Cloudflare. */
function localSfu(): Plugin {
  return {
    name: "3bmp-local-sfu",
    apply: "serve",
    async configureServer(server) {
      const { startLocalSfu } = await import("./dev/local-sfu.ts");
      const sfu = await startLocalSfu(SFU_PORT);
      server.httpServer?.once("close", () => sfu.close());
      server.config.logger.info(`  SFU local em http://127.0.0.1:${SFU_PORT} (sem Cloudflare)`);
      server.config.logger.info(`  Código de convite: ${LOCAL_PASSWORD} · Admin: ${LOCAL_ADMIN}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const local = mode === "offline";
  return {
    // Permite abrir o servidor local por um túnel do cloudflared.
    server: { allowedHosts: [".trycloudflare.com"] },
    oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
    resolve: {
      // Os componentes do shadcn/ui importam "react"; o Preact atende pela camada de compatibilidade.
      alias: [
        { find: "@", replacement: fileURLToPath(new URL("./src/client", import.meta.url)) },
        { find: /^react$/, replacement: "preact/compat" },
        { find: /^react-dom$/, replacement: "preact/compat" },
        { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
        { find: /^react\/jsx-(dev-)?runtime$/, replacement: "preact/jsx-runtime" },
      ],
    },
    plugins: [
      tailwindcss(),
      local && localSfu(),
      cloudflare({
        // O teste ponta a ponta começa sempre com o banco vazio (contas, chat, tags).
        ...(process.env.E2E_FRESH && { persistState: false }),
        ...(local && {
          config: {
            vars: {
              SFU_URL: `http://127.0.0.1:${SFU_PORT}/v1`,
              DEV_ROOM_PASSWORD: LOCAL_PASSWORD,
              ADMIN_USERNAME: LOCAL_ADMIN,
              REALTIME_APP_ID: "local",
              REALTIME_APP_SECRET: "local",
              ...(process.env.USAGE_LIMIT_GB && { USAGE_LIMIT_GB: process.env.USAGE_LIMIT_GB }),
              // O teste ponta a ponta vicia o sapato do Cassino para saber as cartas e encurta o prazo da vez.
              ...(process.env.CASINO_SHOE && { CASINO_SHOE: process.env.CASINO_SHOE }),
              ...(process.env.CASINO_TURN_MS && { CASINO_TURN_MS: process.env.CASINO_TURN_MS }),
            },
          },
        }),
        // O teste ponta a ponta com a Cloudflare usa uma senha própria, sem precisar da sua.
        ...(!local && process.env.E2E_ROOM_PASSWORD && {
          config: {
            vars: {
              DEV_ROOM_PASSWORD: process.env.E2E_ROOM_PASSWORD,
              ADMIN_USERNAME: LOCAL_ADMIN,
              ...(process.env.USAGE_LIMIT_GB && { USAGE_LIMIT_GB: process.env.USAGE_LIMIT_GB }),
              ...(process.env.CASINO_SHOE && { CASINO_SHOE: process.env.CASINO_SHOE }),
              ...(process.env.CASINO_TURN_MS && { CASINO_TURN_MS: process.env.CASINO_TURN_MS }),
            },
          },
        }),
      }),
    ],
  };
});
