import { describe, expect, it } from "vitest";
import { klipySlug, pickMedia } from "../../src/worker/klipy.ts";

describe("GIFs do Klipy", () => {
  it("reconhece só links de GIF do Klipy", () => {
    expect(klipySlug("https://klipy.com/gifs/click-42")).toBe("click-42");
    expect(klipySlug("https://www.klipy.com/gifs/Click-42/")).toBe("click-42");
    expect(klipySlug("http://klipy.com/gifs/click-42")).toBe(null);
    expect(klipySlug("https://klipy.com.evil.com/gifs/x")).toBe(null);
    expect(klipySlug("https://klipy.com/gifs/a/b")).toBe(null);
    expect(klipySlug("https://klipy.com/gifs/../api")).toBe(null);
  });

  it("prefere GIF em tamanho médio, em qualquer lugar da resposta", () => {
    const data = {
      result: true,
      data: {
        slug: "click-42",
        file: {
          hd: { gif: { url: "https://static.klipy.com/ii/a/hd.gif" }, mp4: { url: "https://static.klipy.com/ii/a/hd.mp4" } },
          md: { gif: { url: "https://static.klipy.com/ii/a/md.gif" }, webp: { url: "https://static.klipy.com/ii/a/md.webp" } },
          sm: { gif: { url: "https://static.klipy.com/ii/a/sm.gif" } },
        },
        link: "https://evil.com/x.gif",
      },
    };
    expect(pickMedia(data)).toEqual({ src: "https://static.klipy.com/ii/a/md.gif", type: "image" });
  });

  it("aceita vídeo quando não há GIF, e ignora mídia de fora do Klipy", () => {
    expect(pickMedia({ data: { file: { md: { mp4: { url: "https://static.klipy.com/v.mp4" } } } } }))
      .toEqual({ src: "https://static.klipy.com/v.mp4", type: "video" });
    expect(pickMedia({ data: { url: "https://outro.com/a.gif" } })).toBe(null);
  });
});
