// /api/import?id= — POST: preenche um apartamento com os dados do anúncio.
//  - sem `data` no corpo: o servidor abre a página do anúncio e extrai (funciona no QuintoAndar;
//    Zap e VivaReal bloqueiam acesso automático e a resposta vem com import.status = "bloqueado");
//  - com `data`: dados já extraídos no navegador pelo botão "Enviar para Busca de Apê" (ou a nota
//    do Mapa Sossego), que o servidor valida e grava.
// Nos dois casos, se faltar latitude/longitude, calcula pelo endereço (Nominatim/OpenStreetMap).
import { getOne, putOne } from "../lib/store.js";
import { geocode } from "../lib/geocode.js";
import { locked } from "../lib/lock.js";
import { exige } from "../lib/auth.js";
import { USERS, forViewer } from "../lib/visits.js";
import { extract } from "../public/extract.js";

export const maxDuration = 30;

const ID = /^[\w-]{1,80}$/;
const UA = "BuscaDeApeSP/1.0 (importacao manual de anuncios, uso pessoal)";
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const NUM = ["aluguel", "condominio", "iptu", "total", "area", "quartos", "banheiros", "vagas", "lat", "lng", "sossego", "sossegoNoite", "sossegoDb"];
const STR = ["title", "address", "bairro"];
const LABEL = { aluguel: "aluguel", total: "valor total", area: "área", quartos: "quartos", address: "endereço", photos: "fotos", lat: "localização" };

// aceita só campos conhecidos, com tipos e faixas razoáveis
function clean(d) {
  const o = {};
  if (!d || typeof d !== "object") return o;
  for (const k of NUM) { const v = Number(d[k]); if (d[k] != null && d[k] !== "" && isFinite(v) && v >= (k === "lat" || k === "lng" ? -180 : 0) && v < 1e7) o[k] = v; }
  for (const k of STR) if (typeof d[k] === "string" && d[k].trim()) o[k] = d[k].trim().slice(0, 200);
  if (Array.isArray(d.photos)) { const p = d.photos.filter(u => typeof u === "string" && /^https:\/\//.test(u) && u.length < 600).slice(0, 3); if (p.length) o.photos = p; }
  if (Array.isArray(d.approxLatLng) && d.approxLatLng.length === 2 && d.approxLatLng.every(n => isFinite(+n))) o.approxLatLng = d.approxLatLng.map(Number);
  if (o.lat != null && (o.lat < -34 || o.lat > 6 || o.lng == null)) { delete o.lat; delete o.lng; }
  if (d.unavailable === true) o.unavailable = true;
  if (typeof d.availableFrom === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.availableFrom)) o.availableFrom = d.availableFrom;
  return o;
}

async function fetchPage(url) {
  let res;
  try {
    res = await fetch(url, { headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "pt-BR,pt;q=0.9" }, signal: AbortSignal.timeout(12000) });
  } catch (e) {
    return { error: e.name === "TimeoutError" ? "O site demorou demais para responder." : "Não consegui acessar o site." };
  }
  const html = res.headers.get("content-type")?.includes("html") ? await res.text() : "";
  if (res.status === 403 || res.status === 429 || /just a moment|attention required|cf-chl|captcha/i.test(html.slice(0, 20000)))
    return { blocked: true, error: `O site bloqueia a leitura automática (HTTP ${res.status}).` };
  if (!html) return { error: `Resposta inesperada do site (HTTP ${res.status}).` };
  return { html };
}

export const POST = exige("editar", async req => {
  try {
    const id = new URL(req.url).searchParams.get("id");
    if (!id || !ID.test(id)) return json({ error: "id inválido" }, 400);
    let body = {};
    try { body = (await req.json()) || {}; } catch {}
    const by = USERS.includes(body.by) ? body.by : null;
    const cur = await getOne(id);
    if (!cur) return json({ error: "não encontrado" }, 404);

    // 1) dados: do navegador ou da página baixada pelo servidor
    let data, via, problem = null, blocked = false;
    if (body.data) { data = clean(body.data); via = "navegador"; }
    else {
      via = "servidor";
      if (!/^https?:\/\//.test(cur.url || "")) return json({ error: "anúncio sem link" }, 400);
      const p = await fetchPage(cur.url);
      if (p.html) data = clean(extract(cur.url, p.html));
      else { data = {}; problem = p.error; blocked = !!p.blocked; }
    }
    const isSossego = data.sossego != null && data.aluguel == null && data.total == null;

    // 2) localização: usa a do site; senão geocodifica o endereço (fora da trava, pode levar alguns segundos)
    const addr = data.address || cur.address, bairro = data.bairro || cur.bairro;
    const addrChanged = !!data.address && data.address !== cur.address;
    let loc = null;
    if (!isSossego && data.lat != null) loc = { lat: data.lat, lng: data.lng, geoApprox: false };
    else if (!isSossego && addr && (addrChanged || cur.lat == null)) {
      try { const g = await geocode(addr, bairro); if (g) loc = g; } catch (e) { console.error("geocode:", e.message); }
      if (!loc && data.approxLatLng) loc = { lat: data.approxLatLng[0], lng: data.approxLatLng[1], geoApprox: true };
    }

    // 3) grava dentro da trava, relendo o apartamento para não apagar alterações feitas nesse meio tempo
    return await locked(id, async () => {
      const fresh = await getOne(id);
      if (!fresh) return json({ error: "não encontrado" }, 404);
      const { approxLatLng, unavailable, lat, lng, sossego, sossegoNoite, sossegoDb, ...fields } = data;
      const now = new Date().toISOString();
      let d = { ...fresh };
      if (isSossego) {
        Object.assign(d, { sossego, sossegoNoite, sossegoDb });
      } else {
        Object.assign(d, fields);
        // a data de "Em breve" só vale enquanto o anúncio a informa; numa leitura completa sem ela, sai
        if (via === "servidor" && !problem && !fields.availableFrom) delete d.availableFrom;
        if (sossego != null) Object.assign(d, { sossego, sossegoNoite, sossegoDb });
        if (loc) { d.lat = loc.lat; d.lng = loc.lng; d.geoApprox = !!loc.geoApprox; delete d.geoFailed; }
        else if (addrChanged || (addr && d.lat == null)) { delete d.lat; delete d.lng; d.geoFailed = addr; }
        if (Object.keys(fields).length) d.enriched = true;
        const have = k => k === "lat" ? d.lat != null : k === "photos" ? Array.isArray(d.photos) && d.photos.length : d[k] != null && d[k] !== "";
        const missing = Object.keys(LABEL).filter(k => !have(k)).map(k => LABEL[k]);
        d.import = { status: blocked ? "bloqueado" : problem ? "erro" : "ok", via, at: now, by, missing, ...(problem ? { detail: problem } : {}) };
        if (unavailable) d.check = { status: "removido", detail: "O site diz que o anúncio não está mais disponível.", at: now, by };
        else if (via !== "servidor" || !problem) d.check = { status: "ativo", detail: "Anúncio no ar.", at: now, by };
      }
      d.updatedAt = now;
      if (by) d.updatedBy = by;
      await putOne(id, d);
      return json(forViewer(d, by));
    });
  } catch (e) {
    console.error(e);
    return json({ error: e.message }, 500);
  }
});
