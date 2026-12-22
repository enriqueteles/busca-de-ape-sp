// Gera as camadas de pontos de interesse do mapa em public/pois/*.json.
//   Feiras livres, parques e mercados municipais: GeoSampa (Prefeitura de SP, dados abertos).
//   Academias e supermercados: OpenStreetMap (Overpass API), © colaboradores do OpenStreetMap (ODbL).
// Uso: node scripts/build-pois.mjs            (baixa tudo de novo)
//      CACHE_DIR=/pasta node scripts/build-pois.mjs   (reaproveita arquivos já baixados nessa pasta)
// Rodar de vez em quando para atualizar; o app só lê os arquivos estáticos gerados.
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const OUT = path.join(process.cwd(), "public", "pois");
const CACHE = process.env.CACHE_DIR || null;
const UA = "BuscaDeApeSP/1.0 (app pessoal de busca de apartamentos)";
const GEOSAMPA = l => `https://wms.geosampa.prefeitura.sp.gov.br/geoserver/geoportal/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=geoportal:${l}&outputFormat=application/json&srsName=EPSG:4326`;
const SP_AREA = 'area["boundary"="administrative"]["admin_level"="8"]["name"="São Paulo"]["wikidata"="Q174"]->.sp;';
const OVERPASS = {
  osm_gym: `[out:json][timeout:180];${SP_AREA}(nwr["leisure"="fitness_centre"](area.sp);nwr["amenity"="gym"](area.sp););out center tags;`,
  osm_market: `[out:json][timeout:180];${SP_AREA}(nwr["shop"="supermarket"](area.sp);nwr["shop"="wholesale"]["wholesale"="food"](area.sp););out center tags;`,
};

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function load(name, fetcher) {
  if (CACHE) { try { return JSON.parse(await readFile(path.join(CACHE, name + ".json"), "utf8")); } catch {} }
  for (let wait = 15000, i = 0; i < 5; i++, wait *= 2) {   // Overpass e GeoSampa às vezes respondem "ocupado": espera e tenta de novo
    try { const r = await fetcher(); if (r.ok) return await r.json(); console.warn(`${name}: HTTP ${r.status}, tentando de novo`); }
    catch (e) { console.warn(`${name}: ${e.message}, tentando de novo`); }
    await sleep(wait);
  }
  throw new Error(`não consegui baixar ${name}`);
}
const geosampa = l => load(l, () => fetch(GEOSAMPA(l), { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(180000) }));
const overpass = k => load(k, () => fetch("https://overpass-api.de/api/interpreter", { method: "POST", headers: { "User-Agent": UA, "content-type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(OVERPASS[k]), signal: AbortSignal.timeout(240000) }));

const r6 = n => Math.round(n * 1e5) / 1e5; // ~1 m de precisão, suficiente para um marcador
const title = s => String(s || "").toLowerCase().replace(/(^|[\s\-/(])\S/g, c => c.toUpperCase())
  .replace(/\b(De|Da|Do|Das|Dos|E)\b/g, w => w.toLowerCase()).replace(/,\s*/g, ", ").replace(/\s+/g, " ").trim()
  .replace(/^./, c => c.toUpperCase());
const DIAS = { DOMINGO: 0, SEGUNDA: 1, TERCA: 2, "TERÇA": 2, QUARTA: 3, QUINTA: 4, SEXTA: 5, SABADO: 6, "SÁBADO": 6 };

// Douglas-Peucker para deixar os contornos dos parques leves (tolerância em graus, ~15 m)
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let idx = -1, max = 0;
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
    for (let i = a + 1; i < b; i++) {
      // contorno fechado (início = fim): a "reta" vira um ponto, então mede a distância até ele
      const d = L < 1e-12 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / L;
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function centroid(ring) { let x = 0, y = 0; for (const [a, b] of ring) { x += a; y += b; } return [y / ring.length, x / ring.length]; }

async function main() {
  await mkdir(OUT, { recursive: true });

  // Feiras: [lat, lng, nome, dia da semana (0=dom), endereço]
  const fe = await geosampa("equipamento_feira_livre");
  const feiras = fe.features.filter(f => f.geometry?.coordinates).map(f => {
    const p = f.properties, [lng, lat] = f.geometry.coordinates;
    const diaTxt = String(p.tx_dia_funcionamento || "").toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/-?FEIRA$/, "").trim();
    const dia = DIAS[diaTxt] ?? null;
    return [r6(lat), r6(lng), title(p.nm_equipamento).replace(/\.+$/, ""), dia, title(p.tx_endereco_equipamento)];
  });

  // Parques existentes (os "Proposto…" ficam de fora): {n: nome, t: tipo, c: [lat,lng], p: [[[lng,lat]...]...]}
  const pq = await geosampa("GEOSAMPA_cadparcs_parque_unidade_conservacao");
  const parques = pq.features.filter(f => !/^Proposto/i.test(f.properties.tx_situacao || "") && f.geometry).map(f => {
    const polys = f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates];
    const rings = polys.map(poly => simplify(poly[0], 0.00015).map(([x, y]) => [r6(x), r6(y)])).filter(r => r.length >= 4);
    const biggest = rings.reduce((a, b) => (b.length > a.length ? b : a), rings[0] || []);
    return { n: f.properties.nm_area, t: f.properties.tx_tipo_categoria, c: biggest.length ? centroid(biggest).map(r6) : null, p: rings };
  }).filter(p => p.c && p.p.length);

  // Academias: [lat, lng, nome]
  const gym = await overpass("osm_gym");
  const academias = gym.elements.map(e => {
    const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon, t = e.tags || {};
    return lat == null ? null : [r6(lat), r6(lng), t.name || t.brand || "Academia"];
  }).filter(Boolean);

  // Mercados: supermercados (OSM) + mercados municipais (GeoSampa): [lat, lng, nome, 1 se municipal]
  const mk = await overpass("osm_market"), mm = await geosampa("equipamento_mercados_municipais");
  const mercados = [
    ...mk.elements.map(e => { const lat = e.lat ?? e.center?.lat, lng = e.lon ?? e.center?.lon, t = e.tags || {}; return lat == null ? null : [r6(lat), r6(lng), t.name || t.brand || "Supermercado", 0]; }).filter(Boolean),
    ...mm.features.filter(f => f.geometry?.coordinates).map(f => [r6(f.geometry.coordinates[1]), r6(f.geometry.coordinates[0]), title(f.properties.nm_equipamento), 1]),
  ];

  const meta = { geradoEm: new Date().toISOString(), fontes: { feiras: "GeoSampa (Prefeitura de SP)", parques: "GeoSampa (Prefeitura de SP)", academias: "OpenStreetMap", mercados: "OpenStreetMap + GeoSampa" } };
  for (const [nome, dados] of Object.entries({ feiras, parques, academias, mercados })) {
    const s = JSON.stringify({ ...meta, itens: dados });
    await writeFile(path.join(OUT, nome + ".json"), s);
    console.log(`${nome}: ${dados.length} itens, ${(s.length / 1024).toFixed(0)} KB`);
  }
}
main().catch(e => { console.error(e); process.exit(1); });
