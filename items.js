import { BASES } from './game.js';

// Предмет, созданный админом: характеристики считаются по тем же формулам, что и у обычных, и могут быть переопределены вручную.
const MULT = [1, 1.6, 2.5, 4, 7, 12, 19, 30, 48, 75, 120, 300];
const KEYS = ['phys', 'mag', 'pd', 'md', 'hp', 'crit', 'wt', 'lk'];
const num = (x, max = 1e8) => Math.max(0, Math.min(max, Math.round(Number(x) || 0)));

export function buildCustomItem(p) {
  const cat = ['weapon', 'armor', 'artifact'].includes(p.cat) ? p.cat : 'weapon';
  const b = BASES[cat].find((x) => x[0] === p.base) || BASES[cat][0];
  const r = Math.max(0, Math.min(11, Math.trunc(p.r) || 0));
  const pw = p.pw ? num(p.pw) : Math.round(12 * MULT[r]);
  const mf = b[2], wt0 = b[3], s = { wt: cat === 'artifact' ? 1 : wt0 };
  if (cat === 'weapon') { s.phys = Math.round(pw * (1 - mf)); s.mag = Math.round(pw * mf); s.crit = Math.round((b[0] === 'Кинжал' ? 15 : /Лук|Арбалет/.test(b[0]) ? 9 : 3) + r * 1.5); }
  else if (cat === 'armor') { s.pd = Math.round(pw * (1 - mf)); s.md = Math.round(pw * mf); s.hp = Math.round(pw * wt0 * .1); }
  else { s.hp = Math.round(pw * 2.5); s.md = Math.round(pw * .4); s.mag = Math.round(pw * .3); s.crit = Math.round(2 + r * 1.5); }
  const o = p.s || {};
  for (const k of KEYS) if (o[k] !== undefined && o[k] !== '' && o[k] !== null) s[k] = k === 'crit' ? num(o[k], 100) : num(o[k]);
  return { cat, em: String(p.em || b[1]).slice(0, 4), name: String(p.name || `${b[0]} «Подарок»`).slice(0, 60), base: b[0], r, pw, s, custom: true };
}
