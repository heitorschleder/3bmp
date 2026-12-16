/**
 * Controle de criação de salas, sem banco: o id da sala carrega uma assinatura.
 * Só quem sabe a senha consegue um id válido, e quem recebe o link entra direto.
 */
const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";
const HALF = 12; // 12 caracteres ≈ 62 bits

const encode = (bytes: Uint8Array) => [...bytes].map((b) => ALPHABET[b % 36]).join("");
const utf8 = (s: string) => new TextEncoder().encode(s);

export interface Keys {
  /** Segredo do servidor. Sem ele na chave, um link permitiria testar senhas offline. */
  secret: string;
  password: string;
}

/** Trocar a senha muda a chave e, com isso, invalida os links antigos. */
async function sign(half: string, { secret, password }: Keys) {
  const key = await crypto.subtle.importKey(
    "raw", utf8(JSON.stringify([secret, password])), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return encode(new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(half))).slice(0, HALF));
}

export async function createRoomId(keys: Keys) {
  const half = encode(crypto.getRandomValues(new Uint8Array(HALF)));
  return half + (await sign(half, keys));
}

export async function isRoomId(id: string, keys: Keys) {
  return id.length === HALF * 2 && same(id.slice(HALF), await sign(id.slice(0, HALF), keys));
}

/** Compara os hashes em tempo constante, para o tempo de resposta não dar pistas. */
export async function same(a: string, b: string) {
  const [x, y] = await Promise.all(
    [a, b].map(async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(s)))));
  return x!.reduce((diff, v, i) => diff | (v ^ y![i]!), 0) === 0;
}
