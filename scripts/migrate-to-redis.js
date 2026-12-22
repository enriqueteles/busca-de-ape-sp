// Copia o banco local (data/listings.json) para o Upstash Redis usado na Vercel.
// Uso: node --env-file=.env.local scripts/migrate-to-redis.js [--force]
// Sem --force, pula apartamentos que já existem no Redis (não sobrescreve o que foi editado lá).
import { readFile } from "node:fs/promises";
import path from "node:path";

const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
if (!url || !token) { console.error("Faltam as variáveis do Upstash (rode `vercel env pull .env.local` antes)."); process.exit(1); }

const { Redis } = await import("@upstash/redis");
const redis = new Redis({ url, token });
const KEY = "apsp:listings"; // mesma chave de lib/store.js
const force = process.argv.includes("--force");

const local = JSON.parse(await readFile(path.join(process.cwd(), "data", "listings.json"), "utf8"));
const remote = (await redis.hgetall(KEY)) || {};
const toWrite = {};
let skipped = 0;
for (const [id, d] of Object.entries(local)) {
  if (!force && remote[id]) { skipped++; continue; }
  toWrite[id] = d;
}
if (Object.keys(toWrite).length) await redis.hset(KEY, toWrite);
const after = (await redis.hgetall(KEY)) || {};
console.log(`Local: ${Object.keys(local).length} · gravados agora: ${Object.keys(toWrite).length} · já existiam: ${skipped} · total no Redis: ${Object.keys(after).length}`);
const missing = Object.keys(local).filter(id => !after[id]);
if (missing.length) { console.error("Faltando no Redis:", missing.join(", ")); process.exit(1); }
