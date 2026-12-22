// Banco: um único hash "id -> apartamento".
// Na Vercel usa Upstash Redis (variáveis KV_REST_API_* ou UPSTASH_REDIS_REST_*, criadas pela integração do Marketplace).
// Sem essas variáveis, grava em data/listings.json — só serve para rodar localmente.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const KEY = "apsp:listings";
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const backend = url && token ? "redis" : "arquivo";

let redis = null;
async function r() {
  if (!redis) { const { Redis } = await import("@upstash/redis"); redis = new Redis({ url, token }); }
  return redis;
}

const FILE = path.join(process.cwd(), "data", "listings.json");
async function load() {
  if (process.env.VERCEL) throw new Error("Banco não configurado: conecte o Upstash Redis ao projeto na Vercel (Storage → Upstash → Redis).");
  try { return JSON.parse(await readFile(FILE, "utf8")); }
  catch (e) { if (e.code === "ENOENT") return {}; throw e; }
}
let chain = Promise.resolve(); // uma escrita de arquivo por vez
function save(fn) {
  const p = chain.then(async () => {
    const all = await load(); fn(all);
    await mkdir(path.dirname(FILE), { recursive: true });
    await writeFile(FILE, JSON.stringify(all, null, 2) + "\n");
  });
  chain = p.catch(() => {});
  return p;
}

export async function listAll() {
  if (backend === "redis") return Object.values((await (await r()).hgetall(KEY)) || {});
  return Object.values(await load());
}
export async function getOne(id) {
  if (backend === "redis") return (await (await r()).hget(KEY, id)) ?? null;
  return (await load())[id] ?? null;
}
export async function putOne(id, d) {
  if (backend === "redis") return (await r()).hset(KEY, { [id]: d });
  return save(all => { all[id] = d; });
}
export async function removeOne(id) {
  if (backend === "redis") return (await r()).hdel(KEY, id);
  return save(all => { delete all[id]; });
}

// Contador com validade (limite de tentativas de senha): soma 1 e devolve o total na janela atual.
const local = new Map();
export async function count(name, seconds) {
  const key = `apsp:limite:${name}:${Math.floor(Date.now() / (seconds * 1000))}`;
  if (backend === "arquivo") { local.set(key, (local.get(key) || 0) + 1); return local.get(key); }
  const db = await r();
  const n = await db.incr(key);
  if (n === 1) await db.expire(key, seconds);
  return n;
}
