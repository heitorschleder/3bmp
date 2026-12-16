import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig, type Plugin } from "vite";

const SFU_PORT = 8790;
const LOCAL_PASSWORD = "3bmp";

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
      server.config.logger.info(`  Senha para criar salas: ${LOCAL_PASSWORD}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const local = mode === "offline";
  return {
    oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
    plugins: [
      local && localSfu(),
      cloudflare({
        ...(local && {
          config: {
            vars: {
              SFU_URL: `http://127.0.0.1:${SFU_PORT}/v1`,
              ROOM_PASSWORD: LOCAL_PASSWORD,
              REALTIME_APP_ID: "local",
              REALTIME_APP_SECRET: "local",
            },
          },
        }),
      }),
    ],
  };
});
