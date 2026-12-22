// Extrai os dados de um anúncio (QuintoAndar, Zap, VivaReal, ImovelWeb) a partir do HTML da página.
// O mesmo código roda em dois lugares:
//  - no servidor (api/import.js), com o HTML baixado, para os sites que permitem acesso automático;
//  - no botão "Enviar para Busca de Apê" (favorito do navegador), com o HTML da página aberta,
//    para os sites que bloqueiam o servidor (Zap e VivaReal).
// Só usa operações de texto (sem DOM) e devolve apenas os campos que encontrou.
export function extract(pageUrl, html) {
  const out = {};
  const put = (k, v) => { if (v != null && v !== "" && !(typeof v === "number" && !isFinite(v))) out[k] = v; };
  const money = s => { if (s == null) return null; const m = String(s).match(/\d[\d.]*(,\d+)?/); return m ? +m[0].replace(/\./g, "").replace(",", ".") : null; };
  const int = s => { const m = String(s ?? "").match(/\d+/); return m ? +m[0] : null; };
  const decode = s => s.replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&sup2;/g, "²");
  const toText = s => decode(String(s).replace(/<(script|style|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
  let host = ""; try { host = new URL(pageUrl).hostname.replace(/^www\./, ""); } catch {}

  // ---- QuintoAndar: dados estruturados no __NEXT_DATA__ ----
  const nd = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (nd) {
    try {
      const h = JSON.parse(nd[1])?.props?.pageProps?.initialState?.house?.houseInfo;
      if (h && (h.rentPrice || h.totalCost)) {
        const a = h.address || {};
        put("title", [h.type || "Apartamento", a.neighborhood && `em ${a.neighborhood}`].filter(Boolean).join(" "));
        put("address", a.street || null);
        put("bairro", a.neighborhood || null);
        put("aluguel", h.rentPrice); put("condominio", h.condoPrice); put("iptu", h.iptu || null); put("total", h.totalCost);
        put("area", h.area); put("quartos", h.bedrooms); put("banheiros", h.bathrooms); put("vagas", h.parkingSpaces);
        if (typeof a.lat === "number" && typeof a.lng === "number") { put("lat", +a.lat.toFixed(6)); put("lng", +a.lng.toFixed(6)); }
        const ph = (h.photos || []).map(p => p && p.url).filter(Boolean).slice(0, 3).map(u => `https://www.quintoandar.com.br/img/med/${u}`);
        if (ph.length) out.photos = ph;
        // o QuintoAndar usa "publicado" ou "published" para anúncios no ar; só trata como fora do ar um
        // status que diga isso claramente (status desconhecido não derruba o anúncio)
        if (h.status && !/^(publicado|published)$/i.test(h.status) && /unpublish|despublic|indispon|unavailable|inactive|inativ|rented|alugad|removed|removid|suspend|deactiv|closed|encerrad/i.test(h.status)) out.unavailable = true;
        // "Em breve": imóvel no fim de um contrato, com data prevista de mudança
        const moving = (h.listings || []).map(l => l && l.relistingDetailsDTO && l.relistingDetailsDTO.possibleMovingDate).find(Boolean);
        if (moving && /^\d{4}-\d{2}-\d{2}/.test(moving)) put("availableFrom", moving.slice(0, 10));
      }
    } catch {}
  }

  const text = toText(html);
  const isIW = /(^|\.)imovelweb\.com\.br$/.test(host);

  // ---- ImovelWeb: coordenadas em base64, endereço num título "Rua X, 123, Bairro, São Paulo" ----
  if (isIW) {
    const b64 = k => { const m = html.match(new RegExp(k + '\\s*=\\s*"([^"]+)"')); try { const v = m ? +atob(m[1]) : NaN; return isFinite(v) ? +v.toFixed(6) : null; } catch { return null; } };
    const lat = b64("mapLatOf"), lng = b64("mapLngOf");
    if (lat != null && lng != null && lat < 0 && lng < 0) { put("lat", lat); put("lng", lng); }
    const hm = html.match(/<h[2-4][^>]*>\s*([^<]{3,160}?,\s*S[ãa]o Paulo)\s*<\/h[2-4]>/i);
    if (hm) {
      const parts = decode(hm[1]).split(/\s*,\s*/); parts.pop();               // tira "São Paulo"
      if (parts.length > 1) put("bairro", parts.pop());
      put("address", parts.join(", "));
    }
    const util = int(text.match(/(\d+)\s*m²\s*útil/i)?.[1]), tot = int(text.match(/(\d+)\s*m²\s*tot/i)?.[1]);
    put("area", util ?? tot);
    put("quartos", int(text.match(/(\d+)\s*quartos?\b/i)?.[1]));
    put("banheiros", int(text.match(/(\d+)\s*banheiros?\b/i)?.[1]));
    put("vagas", int(text.match(/(\d+)\s*vagas?\b/i)?.[1]));
    const seen = new Set(), ph = [];
    for (const m of html.matchAll(/imgbr\.imovelwebcdn\.com\/avisos\/(?:resize\/)?((?:\d+\/)+)\d+x\d+\/(\d+)\.jpg/g)) {
      if (seen.has(m[2])) continue; seen.add(m[2]);
      ph.push(`https://imgbr.imovelwebcdn.com/avisos/${m[1]}360x266/${m[2]}.jpg`);
      if (ph.length === 3) break;
    }
    if (ph.length) out.photos = ph;
  }

  // ---- Zap / VivaReal (e genérico): rótulos de preço na página ----
  if (out.aluguel == null) put("aluguel", money((text.match(/Aluguel\s*R\$\s*([\d.,]+)/i) || [])[1]));
  if (out.condominio == null) put("condominio", money((text.match(/Condom[íi]nio\s*R\$\s*([\d.,]+)/i) || [])[1]));
  if (out.iptu == null) put("iptu", money((text.match(/IPTU\s*R\$\s*([\d.,]+)/i) || [])[1]));
  // (no ImovelWeb não há total na página, e "Total R$" pode vir de anúncios parecidos listados abaixo)
  if (out.total == null && !isIW) put("total", money((text.match(/(?:Valor total previsto|Total)\s*R\$\s*([\d.,]+)/i) || [])[1]));
  // preço do JSON-LD quando a página não tem o rótulo "Aluguel"
  if (out.aluguel == null) {
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try { const j = JSON.parse(m[1]); const o = [].concat(j).find(x => x && x.offers); if (o) { put("aluguel", money(o.offers.price)); break; } } catch {}
    }
  }
  // metragem, quartos, banheiros e vagas marcados com itemprop (Zap/VivaReal)
  const prop = name => { const i = html.search(new RegExp(`itemprop="${name}"`)); return i < 0 ? null : toText(html.slice(i, i + 2500)).replace(/^[^>]*>/, ""); };
  const h1 = toText((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || "");
  if (out.area == null) put("area", int((prop("floorSize") || "").match(/(\d+)\s*m²/)?.[1] ?? h1.match(/(\d+)\s*m²/)?.[1]));
  if (out.quartos == null) put("quartos", int((prop("numberOfRooms") || "").match(/(\d+)\s*quarto/i)?.[1] ?? h1.match(/(\d+)\s*quarto/i)?.[1]));
  if (out.banheiros == null) put("banheiros", int((prop("numberOfBathroomsTotal") || "").match(/(\d+)\s*banheiro/i)?.[1]));
  if (out.vagas == null) put("vagas", int((prop("numberOfParkingSpaces") || "").match(/(\d+)\s*vaga/i)?.[1]));
  // endereço: "Rua Lisboa, 1194 - Pinheiros, São Paulo - SP"
  if (!out.address) {
    const m = html.match(/data-testid="location-address"[^>]*>([\s\S]*?)<\/p>/);
    const full = m ? toText(m[1]) : "";
    if (full) {
      const [street, rest = ""] = full.split(/\s+-\s+/);
      put("address", street.trim());
      put("bairro", (rest.split(",")[0] || "").trim() || null);
    }
  }
  // título no mesmo formato dos cards: "Apartamento em Pinheiros"
  if (!out.title && (h1 || out.bairro)) {
    const tipo = (h1.match(/^(Apartamento|Casa|Studio|Kitnet|Cobertura|Flat|Loft|Sobrado)/i) || [])[1] || "Apartamento";
    put("title", out.bairro ? `${tipo[0].toUpperCase()}${tipo.slice(1).toLowerCase()} em ${out.bairro}` : h1.slice(0, 120));
  }
  // coordenadas do mapa embutido; com menos de 4 casas decimais o portal está escondendo o ponto exato
  if (out.lat == null) {
    const m = html.match(/maps\/embed\/v1\/place\?[^"'<>]*?[?&;]q=(-?\d+\.\d+)(?:%2C|,)\s*(-?\d+\.\d+)/i);
    if (m) {
      const dec = Math.min((m[1].split(".")[1] || "").length, (m[2].split(".")[1] || "").length);
      if (dec >= 4) { put("lat", +(+m[1]).toFixed(6)); put("lng", +(+m[2]).toFixed(6)); }
      else out.approxLatLng = [+m[1], +m[2]];
    }
  }
  // fotos: as 3 primeiras da galeria, em tamanho de miniatura
  if (!out.photos) {
    const seen = new Set(), ph = [];
    for (const m of html.matchAll(/https:\/\/resizedimgs\.[a-z.]+\/img\/vr-listing\/([0-9a-f]{32})\/[^"'?\s<>]+?\.(?:webp|jpe?g|png)/gi)) {
      if (seen.has(m[1])) continue; seen.add(m[1]);
      ph.push(m[0] + "?action=fit-in&dimension=480x360");
      if (ph.length === 3) break;
    }
    if (!ph.length) { const og = (html.match(/property="og:image" content="([^"]+)"/) || [])[1]; if (og) ph.push(new URL(decode(og), pageUrl).href); }
    if (ph.length) out.photos = ph;
  }
  if (/n[ãa]o est[áa] mais dispon[íi]vel|Esse im[óo]vel est[áa] indispon[íi]vel/i.test(text)) out.unavailable = true;
  if (out.total == null && out.aluguel != null) put("total", out.aluguel + (out.condominio || 0) + (out.iptu || 0));
  if (out.address) out.address = tidyAddress(out.address, isIW);
  if (isIW && out.bairro && !out.title) put("title", `Apartamento em ${out.bairro}`);
  out.host = host;
  return out;
}

// "R CRISTIANO VIANA, 647 - 6" -> "Rua Cristiano Viana, 647"; "Av. Pompéia, 2391 apto 92" -> "Avenida Pompéia, 2391"
export function tidyAddress(a, addStreetType) {
  let s = String(a).replace(/\s+/g, " ").trim()
    .replace(/\s+(apto|apt\.?|apartamento|ap\.?)\s.*$/i, "")      // tira o número do apartamento
    .replace(/(,\s*\d+)\s*-\s*\d+$/, "$1")                         // "647 - 6" (andar) -> "647"
    .replace(/^(R\.?|RUA)\s+/i, "Rua ").replace(/^(AV\.?|AVENIDA)\s+/i, "Avenida ").replace(/^(AL\.?|ALAMEDA)\s+/i, "Alameda ")
    .replace(/^(TV\.?|TRAVESSA)\s+/i, "Travessa ").replace(/^(PÇA\.?|PCA\.?|PRAÇA)\s+/i, "Praça ");
  if (addStreetType && !/^(Rua|Avenida|Alameda|Travessa|Praça|Estrada|Largo|Viela)\b/.test(s)) s = "Rua " + s;
  if (!s.includes(",")) s = s.replace(/\s+(\d+)$/, ", $1");     // "Rua X 374" -> "Rua X, 374"
  const small = new Set(["de", "da", "do", "das", "dos", "e"]);
  return s.split(" ").map((w, i) => (w.length > 1 && w === w.toUpperCase() && /\p{L}/u.test(w))
    ? (i > 0 && small.has(w.toLowerCase()) ? w.toLowerCase() : w[0] + w.slice(1).toLowerCase()) : w).join(" ");
}

// Lê o resumo de um card da página de resultados de busca. `parts` são os textos do card, na ordem
// (ex.: ["Apartamento para alugar com 67 m², 2 quartos, 1 banheiro, 1 vaga em R$ 1.600/mês",
// "Cond. R$ 320 • IPTU R$ 287", "Jardim Oriental, São Paulo", "Rua Geraldo Salini Romeo"]).
export function extractCard(pageUrl, parts, imgs) {
  const out = {};
  const put = (k, v) => { if (v != null && v !== "" && !(typeof v === "number" && !isFinite(v))) out[k] = v; };
  const money = s => { const m = String(s ?? "").match(/\d[\d.]*/); return m ? +m[0].replace(/\./g, "") : null; };
  const t = parts.join(" | ");
  put("area", +(t.match(/(\d+)\s*m²/) || [])[1] || null);
  put("quartos", +(t.match(/(\d+)\s*(?:quartos?|dorms?\.?|dormit[óo]rios?)/i) || [])[1] || null);
  put("banheiros", +(t.match(/(\d+)\s*(?:banheiros?|ban\.)/i) || [])[1] || null);
  const vg = t.match(/(\d+)\s*vagas?/i); if (vg) put("vagas", +vg[1]); else if (/sem vaga/i.test(t)) put("vagas", 0);
  put("condominio", money((t.match(/Cond[a-zíô.]*\s*R\$\s*([\d.]+)/i) || t.match(/R\$\s*([\d.]+)\s*\|?\s*Condom/i) || [])[1]));
  const ip = t.match(/IPTU\s*(?:R\$\s*([\d.]+)|isento)/i); if (ip) put("iptu", ip[1] ? money(ip[1]) : 0);
  put("aluguel", money((t.match(/R\$\s*([\d.]+)\s*\/\s*m[eê]s/i) || t.match(/Aluguel\s*R\$\s*([\d.]+)/i) || [])[1]));
  if (out.aluguel == null) { const first = t.match(/R\$\s*([\d.]+)/); if (first) put("aluguel", money(first[1])); }
  const tot = t.match(/Total\s*R\$\s*([\d.]+)/i); if (tot) put("total", money(tot[1]));
  else if (out.aluguel != null) put("total", out.aluguel + (out.condominio || 0) + (out.iptu || 0));
  const seg = parts.map(s => s.trim());
  const street = seg.find(s => /^(Rua|R\.|Avenida|Av\.|Alameda|Al\.|Travessa|Tv\.|Pra[çc]a|Estrada|Largo|Viela|Vila)\s/i.test(s) && s.length < 90);
  if (street) put("address", street.replace(/\s*-\s*$/, ""));
  const bairroSeg = seg.find(s => /^[^,|]{2,40},\s*S[ãa]o Paulo\b/.test(s));
  if (bairroSeg) put("bairro", bairroSeg.split(",")[0].trim());
  if (out.bairro) put("title", `Apartamento em ${out.bairro}`);
  const ph = [];
  for (const src of imgs || []) {
    if (!/^https:\/\//.test(src) || /\.svg|logo|icon|avatar/i.test(src)) continue;
    const vr = src.match(/^(https:\/\/resizedimgs\.[a-z.]+\/img\/vr-listing\/[0-9a-f]{32}\/[^?]+)/i);
    const u = vr ? vr[1] + "?action=fit-in&dimension=480x360" : src;
    if (!ph.includes(u)) ph.push(u);
    if (ph.length === 3) break;
  }
  if (ph.length) out.photos = ph;
  return out;
}

// Lê a nota da página de resultado do Mapa Sossego (usado pelo mesmo botão de favorito).
export function extractSossego(pageUrl, text) {
  const m = String(text).match(/DIA\s+(\d{1,3})\s+~?(\d{2,3})\s*dB\(A\)\s+NOITE\s+(\d{1,3})/);
  if (!m) return null;
  // o Mapa Sossego passou a mover "?lat=…&lng=…&apsp=…" para depois do "#": lê dos dois lugares
  const u = new URL(pageUrl), q = u.searchParams, hq = new URLSearchParams(u.hash.replace(/^#/, ""));
  const get = k => q.get(k) || hq.get(k);
  return { sossego: +m[1], sossegoDb: +m[2], sossegoNoite: +m[3], lat: +get("lat") || null, lng: +get("lng") || null, ref: get("apsp") || null };
}
