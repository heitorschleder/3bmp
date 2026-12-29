/**
 * Links do Klipy (https://klipy.com/gifs/<nome>) viram o GIF no chat. A página do Klipy é protegida
 * contra acesso automático, então o GIF vem da API oficial, que pede uma chave gratuita
 * (KLIPY_API_KEY, criada no painel de parceiros do Klipy). Sem a chave, o link fica como link.
 */

export interface Gif {
  src: string;
  type: "image" | "video";
}

const SLUG = /^\/gifs\/([a-z0-9][a-z0-9-]{0,120})\/?$/i;
const DAY = 24 * 60 * 60;

/** O nome do GIF num link do Klipy, ou null se não for um. */
export function klipySlug(link: string): string | null {
  const url = URL.parse(link);
  if (!url || url.protocol !== "https:" || !/^(www\.)?klipy\.com$/.test(url.hostname)) return null;
  return url.pathname.match(SLUG)?.[1]?.toLowerCase() ?? null;
}

// Tamanho preferido: o médio carrega rápido e ainda fica bom no chat.
const SIZES = ["md", "hd", "sm", "xs"];
const FORMATS: Record<string, { type: Gif["type"]; rank: number }> = {
  gif: { type: "image", rank: 3 }, webp: { type: "image", rank: 2 }, mp4: { type: "video", rank: 1 },
};

/**
 * Escolhe o arquivo da resposta da API. O formato exato da resposta não é documentado com
 * detalhe, então procura em qualquer lugar dela um endereço de mídia do Klipy e prefere GIF em
 * tamanho médio. O caminho no JSON (como `file.md.gif.url`) diz o tamanho.
 */
export function pickMedia(data: unknown): Gif | null {
  let best: { gif: Gif; score: number } | null = null;
  const visit = (value: unknown, path: string[]) => {
    if (typeof value === "string") {
      const url = URL.parse(value);
      if (!url || url.protocol !== "https:" || !/(^|\.)klipy\.com$/.test(url.hostname)) return;
      const ext = url.pathname.match(/\.(gif|webp|mp4)$/i)?.[1]?.toLowerCase();
      const format = ext && FORMATS[ext];
      if (!format) return;
      const size = SIZES.findIndex((s) => path.includes(s));
      const score = format.rank * 10 + (size === -1 ? 0 : SIZES.length - size);
      if (!best || score > best.score) best = { gif: { src: url.href, type: format.type }, score };
      return;
    }
    if (Array.isArray(value)) value.forEach((v, i) => visit(v, [...path, String(i)]));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) visit(v, [...path, k]);
  };
  visit(data, []);
  return (best as { gif: Gif } | null)?.gif ?? null;
}

/** Resposta de /api/gif?url=…: o GIF do link, guardado em cache por um dia. */
export async function klipyGif(link: string | null, key: string | undefined): Promise<Response> {
  const slug = link ? klipySlug(link) : null;
  if (!slug) return Response.json({ error: "Não é um link do Klipy." }, { status: 400 });
  if (!key) return Response.json({ error: "GIFs do Klipy não estão configurados." }, { status: 404 });
  const cacheKey = new Request(`https://klipy.cache/gifs/${slug}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  let gif: Gif | null = null;
  try {
    const api = await fetch(`https://api.klipy.com/api/v1/${encodeURIComponent(key)}/gifs/${slug}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (api.ok) gif = pickMedia(await api.json());
    else console.warn("klipy", api.status, slug);
  } catch (e) {
    console.warn("klipy", String(e), slug);
  }
  const response = gif
    ? Response.json(gif, { headers: { "Cache-Control": `private, max-age=${DAY}` } })
    : Response.json({ error: "GIF não encontrado." }, { status: 404, headers: { "Cache-Control": "private, max-age=600" } });
  // Guardar no cache precisa de s-maxage/max-age público; a cópia do cache usa um cabeçalho próprio.
  const stored = new Response(response.clone().body, response);
  stored.headers.set("Cache-Control", gif ? `public, max-age=${DAY}` : "public, max-age=600");
  await cache.put(cacheKey, stored);
  return response;
}
