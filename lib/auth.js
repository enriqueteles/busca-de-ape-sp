// Acesso por senha compartilhada, sem contas: SENHA_EDICAO (tudo) e SENHA_VISUALIZACAO (só leitura).
// Quem acerta a senha recebe um cookie assinado com SESSAO_SEGREDO. A assinatura inclui a senha,
// então trocar uma senha derruba quem entrou com ela.
import { createHmac, createHash, timingSafeEqual } from "node:crypto";

const COOKIE = "apsp_acesso";
const DIAS = 180;
const senhaDe = { editar: () => process.env.SENHA_EDICAO, ver: () => process.env.SENHA_VISUALIZACAO };
const configurado = () => !!(process.env.SESSAO_SEGREDO && senhaDe.editar() && senhaDe.ver());
const norm = s => String(s ?? "").trim().toLowerCase();
const igual = (a, b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());
const assina = (papel, exp) => createHmac("sha256", `${process.env.SESSAO_SEGREDO}\n${senhaDe[papel]()}`).update(`${papel}.${exp}`).digest("base64url");
const json = (data, status, headers) => Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

export function papelDaSenha(senha) {
  if (!configurado()) return null;
  const s = norm(senha);
  return igual(s, norm(senhaDe.editar())) ? "editar" : igual(s, norm(senhaDe.ver())) ? "ver" : null;
}

// "editar" | "ver" | null
export function papelDe(req) {
  // sem senhas definidas: aberto só no computador de quem desenvolve; na Vercel ninguém entra
  if (!configurado()) return process.env.VERCEL ? null : "editar";
  const v = (req.headers.get("cookie") || "").split(/;\s*/).find(c => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  const [papel, exp, sig] = (v || "").split(".");
  if (!Object.hasOwn(senhaDe, papel) || !sig || !(Number(exp) > Date.now())) return null;
  return igual(sig, assina(papel, exp)) ? papel : null;
}

export function cookieDe(papel) {
  const exp = Date.now() + DIAS * 864e5;
  return cookie(papel ? `${papel}.${exp}.${assina(papel, exp)}` : "", papel ? DIAS * 86400 : 0);
}
const cookie = (v, age) => `${COOKIE}=${v}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${process.env.VERCEL ? "; Secure" : ""}`;

// envolve uma função da API: "ver" aceita os dois acessos, "editar" só o de edição
export const exige = (papel, fn) => async req => {
  const p = papelDe(req);
  if (!p) return json({ error: "entre com a senha" }, 401);
  if (papel === "editar" && p !== "editar") return json({ error: "este acesso é só para visualização" }, 403);
  return fn(req, p);
};
