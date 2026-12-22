// Avaliação da visita: `visitScores` guarda as notas num mapa plano "<pessoa>_<categoria>": 1 a 5.
// Para uma pessoa não influenciar a outra, as notas só saem do servidor para a própria dona até as
// duas terem avaliado. Enquanto isso, a outra recebe apenas `visitDone` (quem já avaliou, sem notas).
export const USERS = ["enrique", "jun"];
const KEY = /^(enrique|jun)_[a-z]{2,20}$/;
const ownerOf = k => k.split("_")[0];

// aceita só notas inteiras de 1 a 5, e só as da pessoa que está gravando
export function cleanScores(scores, by) {
  const o = {};
  for (const [k, v] of Object.entries(scores)) {
    if (KEY.test(k) && ownerOf(k) === by && Number.isInteger(v) && v >= 1 && v <= 5) o[k] = v;
  }
  return o;
}

// versão do apartamento que a pessoa `me` pode ver (me nulo = ninguém escolhido)
export function forViewer(d, me) {
  if (!d?.visitScores) return d;
  const entries = Object.entries(d.visitScores);
  const visitDone = Object.fromEntries(USERS.map(u => [u, entries.some(([k]) => ownerOf(k) === u)]));
  const all = USERS.every(u => visitDone[u]);
  return { ...d, visitDone, visitScores: all ? d.visitScores : Object.fromEntries(entries.filter(([k]) => ownerOf(k) === me)) };
}
