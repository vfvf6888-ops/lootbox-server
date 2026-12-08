import { heroDamage } from './hero.js';
import { logAct } from './db.js';

const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };
export const BOSS_COOLDOWN_MS = 180000; // удар раз в 3 минуты

export const getBoss = (db) => { const r = db.prepare('SELECT value FROM config WHERE key=?').get('boss'); return r ? JSON.parse(r.value) : null; };
const setBoss = (db, b) => db.prepare('INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('boss', JSON.stringify(b));

/** Завершает босса (победа или время вышло) и раздаёт награды подарками. Безопасно вызывать много раз. */
export function finalize(db, now = Date.now()) {
  const b = getBoss(db);
  if (!b || b.finalized) return b;
  if (b.status === 'active' && now >= b.endsAt) b.status = 'failed';
  if (b.status === 'active') return b;
  if (b.status === 'dead' || b.status === 'failed') {
    const k = b.status === 'dead' ? 1 : .3, bonus = [3, 2, 1.5];
    const rows = db.prepare('SELECT user_id, damage FROM boss_dmg WHERE boss_id=? ORDER BY damage DESC').all(b.id);
    const ins = db.prepare('INSERT INTO gifts(user_id,coins,shards,note,created_at) VALUES(?,?,?,?,?)');
    db.transaction(() => rows.forEach((r, i) => {
      const m = (b.status === 'dead' && bonus[i]) || 1;
      ins.run(r.user_id, Math.round(b.rewardCoins * k * m), Math.round(b.rewardShards * k * m), `${b.status === 'dead' ? 'Награда за босса' : 'Босс ушёл, утешительный приз'} «${b.name}» (место ${i + 1})`, now);
    }))();
  }
  b.finalized = true;
  setBoss(db, b);
  return b;
}

export function spawnBoss(db, p, now = Date.now()) {
  finalize(db, now);
  const b = { id: now, name: String(p.name || 'Босс').slice(0, 40), emoji: String(p.emoji || '🐉').slice(0, 4), maxHp: Math.max(100, Math.round(p.hp) || 100000), hp: 0,
    startedAt: now, endsAt: now + Math.max(0.01, Number(p.minutes) || 60) * 60000, status: 'active', finalized: false,
    rewardCoins: Math.max(0, Math.round(p.rewardCoins) || 0), rewardShards: Math.max(0, Math.round(p.rewardShards) || 0) };
  b.hp = b.maxHp;
  setBoss(db, b);
  return b;
}
export function stopBoss(db) { const b = getBoss(db); if (b && !b.finalized) { b.status = 'cancelled'; b.finalized = true; setBoss(db, b); } return b; }

export function bossState(db, uid, now = Date.now()) {
  const b = finalize(db, now);
  if (!b || b.status === 'cancelled') return { boss: null };
  const top = db.prepare('SELECT d.user_id id, u.name, d.damage FROM boss_dmg d JOIN users u ON u.id=d.user_id WHERE d.boss_id=? ORDER BY d.damage DESC LIMIT 10').all(b.id);
  const my = db.prepare('SELECT damage, hits FROM boss_dmg WHERE boss_id=? AND user_id=?').get(b.id, uid);
  const rank = my ? db.prepare('SELECT COUNT(*) n FROM boss_dmg WHERE boss_id=? AND damage>?').get(b.id, my.damage).n + 1 : null;
  return {
    boss: { id: b.id, name: b.name, emoji: b.emoji, maxHp: b.maxHp, hp: b.hp, endsAt: b.endsAt, status: b.status },
    cdLeft: Math.max(0, (db.prepare('SELECT boss_at FROM users WHERE id=?').get(uid) || { boss_at: 0 }).boss_at + BOSS_COOLDOWN_MS - now),
    my: my ? { ...my, rank } : null,
    top: top.map((t, i) => ({ rank: i + 1, name: t.name, damage: t.damage, me: t.id === uid })),
  };
}

export function hitBoss(db, uid, now = Date.now()) {
  return db.transaction(() => {
    finalize(db, now);
    const b = getBoss(db);
    if (!b || b.status !== 'active') fail('no_boss');
    const u = db.prepare('SELECT boss_at FROM users WHERE id=?').get(uid);
    if (now - u.boss_at < BOSS_COOLDOWN_MS) throw Object.assign(new Error('cooldown'), { status: 429, extra: { left: u.boss_at + BOSS_COOLDOWN_MS - now } });
    const sv = db.prepare('SELECT data FROM saves WHERE user_id=?').get(uid);
    if (!sv) fail('no_save');
    const h = heroDamage(JSON.parse(sv.data));
    const crit = Math.random() * 100 < h.crit;
    let dmg = Math.max(1, Math.round((h.phys + h.mag) * (.85 + Math.random() * .3) * (crit ? 1.6 : 1)));
    dmg = Math.min(dmg, b.hp);
    b.hp -= dmg;
    db.prepare('INSERT INTO boss_dmg(boss_id,user_id,damage,hits) VALUES(?,?,?,1) ON CONFLICT(boss_id,user_id) DO UPDATE SET damage=damage+excluded.damage, hits=hits+1').run(b.id, uid, dmg);
    db.prepare('UPDATE users SET boss_at=? WHERE id=?').run(now, uid);
    if (b.hp <= 0) b.status = 'dead';
    setBoss(db, b);
    if (b.status === 'dead') { finalize(db, now); logAct(db, uid, 'boss_kill', { boss: b.id }); }
    return { damage: dmg, crit, hp: b.hp, dead: b.status === 'dead' };
  })();
}
