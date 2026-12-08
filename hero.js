// Сервер пересчитывает урон героя по сохранению игрока (те же формулы, что в игре).
const PETS = [['dmg'], ['dodge'], ['xp'], ['dodge', 'luck'], ['luck', 'xp'], ['dmg', 'xp'], ['dmg', 'dodge'], ['luck', 'dmg', 'xp']];
const PB = { dmg: 9 }, PM = [1, 1.5, 2.2, 3, 4.2, 6, 8, 11, 15, 20, 28, 40], RB = [5, 10, 18, 30, 45];
const RMX = { weapon: 400, armor: 260, artifact: 200, pet: 200 };
const num = (x) => (Number.isFinite(+x) ? Math.max(0, Math.min(1e7, +x)) : 0);
const runeEff = (ru) => (RMX[ru.t] || 0) * ((RB[ru.r] || 0) / 45) * (1 + (Math.min(10, num(ru.lv) || 1) - 1) * .3) / 3.7;

export function heroDamage(S) {
  const items = Array.isArray(S.items) ? S.items : [], runes = Array.isArray(S.runes) ? S.runes : [], eq = S.eq || {};
  const rOf = (id) => runes.find((r) => r && r.to === id);
  const es = (it) => {
    const ru = rOf(it.id), s = it.s || {};
    if (!ru || ru.t !== it.cat) return s;
    const m = 1 + runeEff(ru) / 100, o = {};
    for (const k in s) {
      const ap = it.cat === 'weapon' ? (k === 'phys' || k === 'mag') : it.cat === 'armor' ? (k === 'pd' || k === 'md') : k !== 'wt';
      o[k] = ap ? s[k] * m : s[k];
    }
    return o;
  };
  const w = items.find((x) => x && x.id === eq.weapon), a = items.find((x) => x && x.id === eq.armor), r = items.find((x) => x && x.id === eq.artifact);
  const g = (k) => [w, a, r].reduce((t, x) => t + (x ? num(es(x)[k]) : 0), 0);
  const L = Math.max(0, Math.min(200, num(S.lv) - 1));
  const pet = (Array.isArray(S.pets) ? S.pets : []).find((p) => p && p.id === S.pq);
  let pd = 0;
  if (pet && PETS[pet.k] && PETS[pet.k].includes('dmg')) {
    const pr = rOf(pet.id), k = 1 + (pr && pr.t === 'pet' ? runeEff(pr) / 100 : 0);
    pd = Math.round(PB.dmg * (PM[pet.r] || 1) * k);
  }
  const m = 1 + pd / 100;
  return { phys: Math.round((5 + g('phys') + 2 * L) * m), mag: Math.round((g('mag') + L) * m), crit: Math.min(100, Math.round(5 + g('crit'))) };
}
