// Сервер пересчитывает характеристики героя по сохранению игрока (те же формулы, что в игре).
const PETS = [['dmg'], ['dodge'], ['xp'], ['dodge', 'luck'], ['luck', 'xp'], ['dmg', 'xp'], ['dmg', 'dodge'], ['luck', 'dmg', 'xp']];
const PB = { dmg: 9, dodge: 3 }, PM = [1, 1.5, 2.2, 3, 4.2, 6, 8, 11, 15, 20, 28, 40], RB = [5, 10, 18, 30, 45];
const RMX = { weapon: 400, armor: 260, artifact: 200, pet: 200 };
const num = (x) => (Number.isFinite(+x) ? Math.max(0, Math.min(1e8, +x)) : 0);
const runeEff = (ru) => (RMX[ru.t] || 0) * ((RB[ru.r] || 0) / 45) * (1 + (Math.min(10, num(ru.lv) || 1) - 1) * .3) / 3.7;

export function heroStats(S) {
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
  const L = Math.max(0, Math.min(500, num(S.lv) - 1)), wt = g('wt');
  const pet = (Array.isArray(S.pets) ? S.pets : []).find((p) => p && p.id === S.pq);
  let pdmg = 0, pdodge = 0;
  if (pet && PETS[pet.k]) {
    const pr = rOf(pet.id), k = 1 + (pr && pr.t === 'pet' ? runeEff(pr) / 100 : 0), pm = PM[pet.r] || 1;
    if (PETS[pet.k].includes('dmg')) pdmg = Math.round(PB.dmg * pm * k);
    if (PETS[pet.k].includes('dodge')) pdodge = Math.round(PB.dodge * pm * k);
  }
  const m = 1 + pdmg / 100;
  return {
    phys: Math.round((5 + g('phys') + 2 * L) * m), mag: Math.round((g('mag') + L) * m), pd: Math.round(g('pd') + L), md: Math.round(g('md') + L),
    hp: Math.round(100 + g('hp') + 12 * L), crit: Math.min(100, Math.round(5 + g('crit'))), dodge: Math.min(60, Math.max(0, Math.round(25 - wt * 1.2)) + pdodge),
  };
}
export const heroDamage = (S) => { const h = heroStats(S); return { phys: h.phys, mag: h.mag, crit: h.crit }; };
export const heroPower = (h) => Math.round((h.phys + h.mag) * 2 + h.pd + h.md + h.hp / 5);
