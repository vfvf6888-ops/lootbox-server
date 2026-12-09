// ПвП: автобой двух героев по их сохранениям. Всё считает сервер.
export const PVP_COOLDOWN_MS = 20000;

export function simulate(A, B, rnd = Math.random) {
  const hpA = Math.max(1, A.hp * 5), hpB = Math.max(1, B.hp * 5);
  let a = hpA, b = hpB;
  const log = [];
  const hit = (X, Y) => {
    if (rnd() * 100 < Y.dodge) return { dmg: 0, dodge: true, crit: false };
    const r = () => .85 + rnd() * .3;
    let d = Math.max(0, X.phys * r() - Y.pd * .5) + Math.max(0, X.mag * r() - Y.md * .5);
    d = Math.max(d, (X.phys + X.mag) * .05, 1);
    const crit = rnd() * 100 < X.crit;
    return { dmg: Math.round(d * (crit ? 1.6 : 1)), dodge: false, crit };
  };
  for (let i = 0; i < 30 && a > 0 && b > 0; i++) {
    const h1 = hit(A, B); b -= h1.dmg; log.push({ s: 'a', dmg: h1.dmg, crit: h1.crit, dodge: h1.dodge, hpA: a, hpB: Math.max(0, b) });
    if (b <= 0) break;
    const h2 = hit(B, A); a -= h2.dmg; log.push({ s: 'b', dmg: h2.dmg, crit: h2.crit, dodge: h2.dodge, hpA: Math.max(0, a), hpB: b });
  }
  const win = b <= 0 && a > 0 ? true : a <= 0 ? false : a / hpA > b / hpB;
  return { win, log, maxA: hpA, maxB: hpB };
}

/** Изменение трофеев по формуле Эло (K=30). */
export const eloDelta = (myPvp, oppPvp, win) => Math.round(30 * ((win ? 1 : 0) - 1 / (1 + 10 ** ((oppPvp - myPvp) / 400))));
