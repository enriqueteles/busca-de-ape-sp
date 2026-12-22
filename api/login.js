// /api/login — POST {senha} entra e grava o cookie; DELETE sai.
import { createHash } from "node:crypto";
import { count } from "../lib/store.js";
import { papelDaSenha, cookieDe } from "../lib/auth.js";

const json = (data, status, headers) => Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

// a senha é curta: limita tentativas por endereço e no total (quem já entrou não é afetado)
async function excedeu(req) {
  const ip = req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for") || "local";
  const quem = createHash("sha256").update(ip).digest("hex").slice(0, 16);
  if (await count(quem, 15 * 60) > 10) return true;
  return await count("total", 60 * 60) > 60;
}

export async function POST(req) {
  try {
    if (await excedeu(req)) return json({ error: "muitas tentativas" }, 429);
  } catch (e) { console.error(e); return json({ error: "indisponível" }, 503); }
  let senha = "";
  try { senha = (await req.json())?.senha; } catch {}
  const papel = typeof senha === "string" && senha.length <= 200 ? papelDaSenha(senha) : null;
  if (!papel) {
    await new Promise(r => setTimeout(r, 700)); // freia tentativas em série
    return json({ error: "senha incorreta" }, 401);
  }
  return json({ papel }, 200, { "set-cookie": cookieDe(papel) });
}

export const DELETE = () => json({ ok: true }, 200, { "set-cookie": cookieDe(null) });
