// Popula o banco com os apartamentos de um CSV exportado da planilha "Achados".
// Uso: node scripts/seed.js [arquivo.csv]   (sem argumento, usa o primeiro .csv da raiz)
// Apartamentos que já estão no banco são pulados, então pode rodar de novo sem duplicar nem mudar o addedAt.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { getOne, putOne, backend } from "../lib/store.js";
import { fillLocation } from "../lib/geocode.js";

// mesmas regras do app (public/index.html) para normalizar o link e gerar o id
const SOURCES = [
  { key: "quintoandar", host: /quintoandar\.com\.br$/ },
  { key: "vivareal", host: /vivareal\.com\.br$/ },
  { key: "zap", host: /zapimoveis\.com\.br$/ },
  { key: "imovelweb", host: /imovelweb\.com\.br$/ },
];
const srcOf = u => { try { const host = new URL(u).hostname.replace(/^www\./, ""); return SOURCES.find(s => s.host.test(host)) || null; } catch { return null; } };
function normUrl(u) { const x = new URL(u); x.hash = ""; if (srcOf(u)) x.search = ""; return x.origin + x.pathname.replace(/\/+$/, "") + x.search; }
function idFor(u) { let h1 = 0x811c9dc5; for (let i = 0; i < u.length; i++) { h1 ^= u.charCodeAt(i); h1 = Math.imul(h1, 0x01000193) >>> 0; } return "l-" + h1.toString(36) + "-" + u.length.toString(36); }

function parseCSV(t) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
const money = s => { const v = String(s || "").replace(/[^\d,]/g, "").replace(",", "."); return v ? +v : null; };
const int = (s, re) => { const m = String(s || "").match(re); return m ? +m[1] : null; };

const file = process.argv[2] || (await readdir(".")).find(f => f.toLowerCase().endsWith(".csv"));
if (!file) { console.error("Nenhum CSV encontrado."); process.exit(1); }
const [head, ...rows] = parseCSV((await readFile(file, "utf8")).replace(/^﻿/, ""));
const col = name => head.findIndex(h => h.trim().toLowerCase().startsWith(name));
const C = { onda: col("onda"), nota: col("classif"), imovel: col("imóvel"), link: col("link"), end: col("endereço"), metr: col("metragem"), alug: col("aluguel"), cond: col("condomínio"), total: col("valor total"), vaga: col("vaga") };

console.log(`Banco: ${backend} · arquivo: ${path.basename(file)} · ${rows.length} linhas`);
let added = 0, skipped = 0;
for (const r of rows) {
  const raw = (r[C.link] || "").trim();
  let url; try { url = normUrl(raw); } catch { console.log(`  pulei (link inválido): ${raw.slice(0, 60)}`); skipped++; continue; }
  const id = idFor(url);
  if (await getOne(id)) { skipped++; continue; }
  const imovel = r[C.imovel] || "", vaga = r[C.vaga] || "", now = new Date().toISOString();
  const d = {
    id, url, source: srcOf(url)?.key || "outro", status: "ativo", favorite: false,
    rating: int(r[C.nota], /(\d)/) || 0, notes: "", enriched: true,
    onda: r[C.onda] || null,
    bairro: (imovel.match(/\(([^)]+)\)/) || [])[1] || null,
    address: (r[C.end] || "").trim() || null,
    area: int(r[C.metr], /(\d+)\s*m/), quartos: int(r[C.metr], /(\d+)\s*quarto/),
    aluguel: money(r[C.alug]),
    condominio: money(r[C.cond]), // na planilha esta coluna é "Condomínio + IPTU"
    total: money(r[C.total]),
    vagas: /sem vaga/i.test(vaga) ? 0 : int(vaga, /(\d+)/),
    addedAt: now, updatedAt: now,
  };
  const g = await fillLocation(d);
  await putOne(id, g);
  added++;
  console.log(`  + ${d.address || url} → ${g.lat != null ? `${g.lat}, ${g.lng}${g.geoApprox ? " (aprox.)" : ""}` : "sem localização"}`);
}
console.log(`Pronto: ${added} adicionados, ${skipped} já existiam ou foram pulados.`);
