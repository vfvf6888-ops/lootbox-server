// Донат за Telegram Stars. Цену (stars) можно менять здесь.
export const SKUS = {
  ins1: { emoji: '🛡️', title: 'Страховка ракеты ×1', desc: 'Если ракета взорвётся, предмет не уничтожится.', stars: 15, give: { ins: 1 } },
  ins5: { emoji: '🛡️', title: 'Страховка ракеты ×5', desc: 'Пять страховок: предмет не уничтожится при взрыве ракеты.', stars: 60, give: { ins: 5 } },
  coins_s: { emoji: '🪙', title: '25 000 монет', desc: 'Игровые монеты.', stars: 20, give: { coins: 25000 } },
  coins_m: { emoji: '💰', title: '150 000 монет', desc: 'Игровые монеты.', stars: 100, give: { coins: 150000 } },
  coins_l: { emoji: '🏦', title: '1 000 000 монет', desc: 'Игровые монеты.', stars: 500, give: { coins: 1000000 } },
  dc1: { emoji: '🎁', title: 'Уникальный ящик', desc: 'Гарантированно предмет редкости «Уникальный».', stars: 50, give: { dc: 1 } },
  dc5: { emoji: '🎁', title: 'Уникальные ящики ×5', desc: 'Пять ящиков с гарантированной редкостью «Уникальный».', stars: 200, give: { dc: 5 } },
  vip7: { emoji: '👑', title: 'VIP на 7 дней', desc: '+50% опыта, +30 удачи, корона в рейтинге.', stars: 100, give: { vipDays: 7 } },
  vip30: { emoji: '👑', title: 'VIP на 30 дней', desc: '+50% опыта, +30 удачи, корона в рейтинге.', stars: 300, give: { vipDays: 30 } },
};

export const parsePayload = (p) => { const m = /^([a-z0-9_]+):(\d+)$/.exec(String(p || '')); return m ? { sku: m[1], uid: Number(m[2]) } : null; };

/** Выдаёт набор: монеты, осколки, страховки, ящики приходят подарком, VIP записывается на сервере сразу. */
export function grantProducts(db, uid, g, note = 'Подарок от администрации', now = Date.now()) {
  const n = (x) => Math.max(0, Math.min(1e9, Math.trunc(Number(x)) || 0));
  if (n(g.coins) || n(g.shards) || n(g.ins) || n(g.dc)) {
    db.prepare('INSERT INTO gifts(user_id,coins,shards,ins,dc,note,created_at) VALUES(?,?,?,?,?,?,?)').run(uid, n(g.coins), n(g.shards), n(g.ins), n(g.dc), String(note).slice(0, 80), now);
  }
  if (n(g.vipDays)) {
    db.prepare('UPDATE users SET vip_until = MAX(vip_until, ?) + ? WHERE id=?').run(now, n(g.vipDays) * 86400000, uid);
  }
}

export function fulfill(db, uid, sku, stars, charge, now = Date.now()) {
  const s = SKUS[sku];
  if (!s || s.stars !== stars) throw new Error('bad_order');
  const res = db.prepare('INSERT OR IGNORE INTO payments(charge_id,user_id,sku,stars,ts) VALUES(?,?,?,?,?)').run(String(charge), uid, sku, stars, now);
  if (!res.changes) return { dup: true, title: s.title };
  grantProducts(db, uid, s.give, 'Покупка: ' + s.title, now);
  return { ok: true, title: s.title };
}
