// Latitude/longitude a partir do endereço, pelo Nominatim (OpenStreetMap): grátis e sem chave,
// mas a política de uso pede no máximo 1 requisição por segundo e um User-Agent que identifique o app.
const UA = "BuscaDeApeSP/1.0 (app pessoal de busca de apartamentos)";
const SP_VIEWBOX = "-46.83,-23.36,-46.36,-24.01"; // município de São Paulo

let last = 0;
async function nominatim(q) {
  const wait = last + 1100 - Date.now();
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  last = Date.now();
  const u = new URL("https://nominatim.openstreetmap.org/search");
  u.search = new URLSearchParams({ q, format: "jsonv2", limit: "1", countrycodes: "br", viewbox: SP_VIEWBOX, bounded: "1", addressdetails: "1" });
  const res = await fetch(u, { headers: { "User-Agent": UA, "Accept-Language": "pt-BR" }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Nominatim ${res.status}`);
  return (await res.json())[0] || null;
}

// Retorna {lat, lng, geoApprox} ou null. geoApprox = sem número da casa (o ponto é o meio da rua).
export async function geocode(address, bairro) {
  if (!address) return null;
  const tries = [[address, bairro, "São Paulo, SP"], [address, "São Paulo, SP"]].map(p => p.filter(Boolean).join(", "));
  for (const q of [...new Set(tries)]) {
    const hit = await nominatim(q);
    if (hit) return { lat: +(+hit.lat).toFixed(6), lng: +(+hit.lon).toFixed(6), geoApprox: !hit.address?.house_number };
  }
  return null;
}

const hasLoc = d => d.lat != null && d.lng != null && d.lat !== "" && d.lng !== "";

// Preenche lat/lng só quando faltam; geoFailed guarda o endereço que não foi encontrado, para não repetir a busca.
export async function fillLocation(d) {
  if (hasLoc(d) || !d.address || d.geoFailed === d.address) return d;
  try {
    const g = await geocode(d.address, d.bairro);
    if (!g) return { ...d, geoFailed: d.address };
    const { geoFailed, ...rest } = d;
    return { ...rest, ...g };
  } catch (e) {
    console.error("geocode:", e.message);
    return d; // falha de rede: tenta de novo na próxima gravação
  }
}
