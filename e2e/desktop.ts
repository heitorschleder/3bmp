/**
 * Teste do app (pasta desktop/): abre o Electron apontando para o servidor
 * local, cria uma conta, liga o atalho global e abre o seletor de tela.
 * Precisa de `npm install` em desktop/. O seletor recebe telas falsas, para
 * não depender da permissão de gravação de tela do sistema.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright-core";
import { createServer } from "vite";

const desktop = fileURLToPath(new URL("../desktop", import.meta.url));
const shots = process.env.SHOTS;
process.env.E2E_FRESH = "1";
process.env.SFU_PORT = "8793";
const server = await createServer({ mode: "offline", server: { port: 5399, strictPort: true }, logLevel: "warn" });
await server.listen();
const binary = createRequire(`${desktop}/package.json`)("electron") as unknown as string;
const app = await electron.launch({ executablePath: binary, args: [desktop], env: { ...process.env, BMP_URL: "http://localhost:5399" } });

try {
  const page = await app.firstWindow();
  await page.getByRole("tab", { name: "Criar conta" }).click();
  await page.getByLabel("Usuário").fill("ana");
  await page.getByLabel("Apelido").fill("Ana");
  await page.getByLabel("Senha", { exact: true }).fill("senha-de-ana");
  await page.getByLabel("Código de convite").fill("3bmp");
  await page.locator("form").getByRole("button", { name: "Criar conta e entrar" }).click();
  await page.getByRole("complementary", { name: "Membros" }).getByText("Ana (você)").waitFor();
  assert.equal(await page.evaluate(() => (window as any).desktop?.version), "1.1.0");
  assert.equal(await page.getByText("Baixar o app para Windows").count(), 0, "dentro do app não oferece baixar");
  console.log("  ok  o app abre o site, entra e expõe a ponte");

  await page.getByRole("button", { name: /^Geral/ }).click();
  await page.getByText(/Conectado em Geral|Conectando em Geral/).waitFor();
  await page.getByRole("button", { name: "Configurações de voz" }).click();
  await page.getByRole("button", { name: "Definir" }).click();
  await page.keyboard.press("F8");
  await page.getByText("Funciona mesmo com o jogo em foco").waitFor();
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("F8")), true);
  await page.getByRole("button", { name: "Remover" }).click();
  assert.equal(await app.evaluate(({ globalShortcut }) => globalShortcut.isRegistered("F8")), false);
  await page.keyboard.press("Escape");
  console.log("  ok  atalho registrado no sistema e retirado");

  await page.getByRole("button", { name: "Opções do app" }).click();
  const autostart = page.getByRole("checkbox", { name: "Abrir junto com o Windows" });
  await autostart.waitFor();
  assert.equal(await autostart.isEnabled(), true);
  assert.equal(await autostart.isChecked(), false, "rodando do código, não liga sozinho");
  await autostart.click();
  await page.waitForFunction(() => (window as any).desktop.getAutoStart());
  assert.equal(await autostart.isChecked(), true);
  await autostart.click();
  await page.waitForFunction(async () => !(await (window as any).desktop.getAutoStart()));
  await page.keyboard.press("Escape");
  console.log("  ok  opção de abrir junto com o Windows liga e desliga");

  // Telas falsas no lugar das de verdade.
  await app.evaluate(({ desktopCapturer, nativeImage }) => {
    const img = nativeImage.createFromDataURL("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
    desktopCapturer.getSources = async () => [
      { id: "screen:1:0", name: "Tela inteira", thumbnail: img.resize({ width: 320, height: 180 }), display_id: "1", appIcon: nativeImage.createEmpty() },
      { id: "window:42:0", name: "Counter-Strike 2", thumbnail: img.resize({ width: 320, height: 180 }), display_id: "", appIcon: nativeImage.createEmpty() },
    ] as never;
  });
  await page.getByRole("button", { name: "Compartilhar tela" }).click();
  const opened = app.waitForEvent("window");
  await page.getByRole("button", { name: "Escolher tela" }).click();
  const picker = await opened;
  await picker.getByRole("button", { name: "Counter-Strike 2" }).waitFor();
  assert.equal(await picker.getByRole("button", { name: "Compartilhar", exact: true }).isDisabled(), true);
  await picker.getByRole("button", { name: "Counter-Strike 2" }).click();
  assert.equal(await picker.getByRole("button", { name: "Compartilhar", exact: true }).isDisabled(), false);
  if (shots) await picker.screenshot({ path: `${shots}/app-seletor.png` });
  await picker.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Compartilhar tela" }).waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.getByText("Não foi possível capturar").count(), 0, "cancelar não mostra erro");
  console.log("  ok  seletor de tela abre, escolhe e cancela sem erro");
  if (shots) await page.screenshot({ path: `${shots}/app-janela.png` });

  console.log("\nTudo certo.");
} finally {
  await app.close();
  await server.close();
}
