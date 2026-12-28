import { describe, expect, it } from "vitest";
import { gifUrl } from "../src/client/chat";

describe("gifUrl", () => {
  it("transforma a página do GIPHY no GIF direto", () => {
    expect(gifUrl("https://giphy.com/gifs/cat-funny-JIX9t2j0ZTN9S")).toBe("https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif");
    expect(gifUrl("https://giphy.com/gifs/JIX9t2j0ZTN9S")).toBe("https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif");
  });

  it("aceita link direto de imagem", () => {
    expect(gifUrl(" https://media.tenor.com/abc/risada.gif ")).toBe("https://media.tenor.com/abc/risada.gif");
    expect(gifUrl("https://exemplo.com/foto.JPG")).toBe("https://exemplo.com/foto.JPG");
  });

  it("ignora texto comum, http e links no meio da frase", () => {
    expect(gifUrl("olha https://exemplo.com/a.gif")).toBeNull();
    expect(gifUrl("http://exemplo.com/a.gif")).toBeNull();
    expect(gifUrl("https://exemplo.com/pagina")).toBeNull();
    expect(gifUrl("bora jogar")).toBeNull();
  });
});
