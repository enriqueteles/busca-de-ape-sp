// /api/listings — GET lista; PUT ?id= cria/substitui; PATCH ?id= altera campos; DELETE ?id= remove.
import { listAll, getOne, putOne, removeOne } from "../lib/store.js";
import { fillLocation } from "../lib/geocode.js";
import { locked } from "../lib/lock.js";
import { exige } from "../lib/auth.js";
import { USERS, cleanScores, forViewer } from "../lib/visits.js";

const ID = /^[\w-]{1,80}$/;
const MERGED = ["ratings", "comments", "visitScores"];
const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });
const idOf = req => { const id = new URL(req.url).searchParams.get("id"); return id && ID.test(id) ? id : null; };
async function body(req) {
  try { const b = await req.json(); return b && typeof b === "object" && !Array.isArray(b) ? b : null; }
  catch { return null; }
}
const guard = (papel, fn) => exige(papel, async (req, p) => {
  try { return await fn(req, p); }
  catch (e) { console.error(e); return json({ error: e.message }, 500); }
});

// ?me= diz quem está vendo: as notas de visita da outra pessoa só saem depois que as duas avaliaram
export const GET = guard("ver", async (req, papel) => {
  const q = new URL(req.url).searchParams.get("me"), me = papel === "editar" && USERS.includes(q) ? q : null;
  const res = json((await listAll()).map(d => forViewer(d, me)));
  res.headers.set("x-papel", papel);
  return res;
});

// addedAt é sempre do servidor e nunca muda depois que o apartamento entra no app
export const PUT = guard("editar", async req => {
  const id = idOf(req), b = await body(req);
  if (!id || !b) return json({ error: "id ou corpo inválido" }, 400);
  return locked(id, async () => {
    const cur = await getOne(id), now = new Date().toISOString();
    const { visitDone: _vd, visitScores: _vs, ...doc } = b; // avaliações só entram pelo PATCH
    if (cur?.visitScores) doc.visitScores = cur.visitScores;
    const d = await fillLocation({ ...doc, id, addedAt: cur?.addedAt ?? now, addedBy: cur ? cur.addedBy : b.addedBy, updatedAt: now });
    await putOne(id, d);
    return json(forViewer(d, b.updatedBy), cur ? 200 : 201);
  });
});

export const PATCH = guard("editar", async req => {
  const id = idOf(req), b = await body(req);
  if (!id || !b) return json({ error: "id ou corpo inválido" }, 400);
  return locked(id, async () => {
    const cur = await getOne(id);
    if (!cur) return json({ error: "não encontrado" }, 404);
    const { id: _id, addedAt: _added, addedBy: _by, visitDone: _vd, ...patch } = b;
    if ("visitScores" in patch) patch.visitScores = cleanScores(patch.visitScores || {}, b.updatedBy);
    // notas e comentários são por usuário: mescla chave a chave (null apaga) para que a gravação
    // de um não sobrescreva a do outro
    for (const k of MERGED) {
      if (patch[k] && typeof patch[k] === "object" && !Array.isArray(patch[k])) {
        const m = { ...(cur[k] && typeof cur[k] === "object" ? cur[k] : {}) };
        for (const [kk, v] of Object.entries(patch[k])) { if (v == null) delete m[kk]; else m[kk] = v; }
        patch[k] = m;
      }
    }
    const d = await fillLocation({ ...cur, ...patch, updatedAt: new Date().toISOString() });
    await putOne(id, d);
    return json(forViewer(d, b.updatedBy));
  });
});

export const DELETE = guard("editar", async req => {
  const id = idOf(req);
  if (!id) return json({ error: "id inválido" }, 400);
  await removeOne(id);
  return new Response(null, { status: 204 });
});
