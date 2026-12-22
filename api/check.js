// /api/check?id= — POST: abre a página do anúncio e diz se ele ainda está no ar.
// Grava o resultado em `check` ({status, at, by, detail}) e devolve o apartamento atualizado.
// status: "ativo" | "removido" | "indefinido" (o site bloqueou, demorou ou respondeu algo inesperado).
// Uma requisição por anúncio, disparada à mão pelo botão "Verificar anúncios"; só acessa páginas
// de anúncio, que os robots.txt dos portais permitem.
import { getOne, putOne } from "../lib/store.js";
import { locked } from "../lib/lock.js";
import { exige } from "../lib/auth.js";
import { USERS, forViewer } from "../lib/visits.js";

export const maxDuration = 30; // segundos (Vercel): o site do anúncio pode demorar até 10 s por salto

const ID = /^[\w-]{1,80}$/;
const UA = "BuscaDeApeSP/1.0 (verificacao manual de anuncios, uso pessoal)";
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

const GONE = /n[ãa]o est[áa] mais dispon[íi]vel|im[óo]vel (est[áa] )?indispon[íi]vel|an[úu]ncio (foi )?(removido|desativado|encerrado|pausado)|p[áa]gina n[ãa]o (foi )?encontrada|j[áa] foi alugado/i;
const CHALLENGE = /just a moment|attention required|cf-chl|captcha|access denied|are you a robot/i;

// número que identifica o anúncio na URL de cada portal
function listingNum(url) {
  const u = new URL(url);
  return (u.pathname.match(/\/imovel\/(\d+)/) || u.pathname.match(/-id-(\d+)/) || u.pathname.match(/-(\d{6,})\.html$/) || [])[1] || null;
}
const isListingPath = p => /\/imovel\/|\/propriedades\//.test(p);

async function inspect(url) {
  const num = listingNum(url);
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    let res;
    try {
      res = await fetch(cur, {
        redirect: "manual",
        headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "pt-BR,pt;q=0.9" },
        signal: AbortSignal.timeout(10000),
      });
    } catch (e) {
      return { status: "indefinido", detail: e.name === "TimeoutError" ? "O site demorou demais para responder." : "Não consegui acessar o site." };
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      const next = new URL(res.headers.get("location"), cur);
      // redirecionou para "indisponível" ou para fora da página do anúncio (busca, home): saiu do ar
      if (/indisponivel/i.test(next.pathname)) return { status: "removido", detail: "O site redireciona para a página de imóvel indisponível." };
      if (!isListingPath(next.pathname)) return { status: "removido", detail: "O anúncio agora redireciona para uma busca do site." };
      cur = next.href; continue;
    }
    const body = res.headers.get("content-type")?.includes("html") ? (await res.text()).slice(0, 1_500_000) : "";
    const hasListing = !!num && body.includes(num) && /R\$\s?\d/.test(body) && !GONE.test(body.slice(0, 400_000));
    if (res.status === 404 || res.status === 410) {
      // o QuintoAndar responde 404 mesmo em anúncios no ar, então o conteúdo decide
      return hasListing ? { status: "ativo", detail: "Anúncio no ar." } : { status: "removido", detail: "A página do anúncio não existe mais." };
    }
    if (res.status === 403 || res.status === 429 || res.status >= 500 || CHALLENGE.test(body.slice(0, 20000))) {
      return { status: "indefinido", detail: `O site bloqueou a verificação automática (HTTP ${res.status}). Abra o anúncio para conferir.` };
    }
    if (res.ok) {
      if (GONE.test(body) && !hasListing) return { status: "removido", detail: "O site diz que o anúncio não está mais disponível." };
      return { status: "ativo", detail: "Anúncio no ar." };
    }
    return { status: "indefinido", detail: `Resposta inesperada do site (HTTP ${res.status}).` };
  }
  return { status: "indefinido", detail: "Redirecionamentos demais." };
}

export const POST = exige("editar", async req => {
  try {
    const id = new URL(req.url).searchParams.get("id");
    if (!id || !ID.test(id)) return json({ error: "id inválido" }, 400);
    let by = null;
    try { const b = await req.json(); if (USERS.includes(b?.by)) by = b.by; } catch {}
    const cur = await getOne(id);
    if (!cur) return json({ error: "não encontrado" }, 404);
    if (!/^https?:\/\//.test(cur.url || "")) return json({ error: "anúncio sem link" }, 400);
    const r = await inspect(cur.url);
    // grava dentro da trava e relendo, para não apagar alterações feitas enquanto o site respondia
    return await locked(id, async () => {
      const fresh = await getOne(id);
      if (!fresh) return json({ error: "não encontrado" }, 404);
      const d = { ...fresh, check: { ...r, at: new Date().toISOString(), by } };
      await putOne(id, d);
      return json(forViewer(d, by));
    });
  } catch (e) {
    console.error(e);
    return json({ error: e.message }, 500);
  }
});
