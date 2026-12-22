// Uma alteração por vez em cada apartamento: sem isso, duas gravações simultâneas (Enrique e Jun
// comentando juntos, ou uma verificação de anúncio terminando no meio de uma edição) leem o mesmo
// estado e a última apaga a outra. Vale dentro de um mesmo processo; na Vercel duas instâncias
// diferentes ainda podem colidir, mas com dois usuários isso é raro.
const locks = new Map();
export function locked(id, fn) {
  const run = (locks.get(id) || Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return run;
}
