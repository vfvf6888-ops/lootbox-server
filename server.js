import express from 'express';
import { verifyInitData } from './auth.js';
import { genItem, R, SHARDS, xpNeed } from './game.js';
import { buildCustomItem } from './items.js';
import { heroStats, heroPower } from './hero.js';
import { simulate, eloDelta, PVP_COOLDOWN_MS } from './pvp.js';
import { SKUS, grantProducts } from './shop.js';
import { bossState, hitBoss, spawnBoss, stopBoss, getBoss, finalize } from './boss.js';
import { getCrates, setCrateOverride, logAct, getEvent, setEvent } from './db.js';

export function createApp({ db, token, adminIds = [], bonusCd = 300, dev = false, broadcast = async () => 0, allowOrigin = '*', invoices = null, onChange = () => {} }) {
  const app = express();
  app.use((req, res, next) => { // CORS: игра может лежать на другом домене (Hugging Face)
    res.set({ 'Access-Control-Allow-Origin': allowOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Dev-User', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Max-Age': '86400' });
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  const here = (f) => new URL('./' + f, import.meta.url).pathname;
  app.get(['/', '/index.html'], (req, res) => res.sendFile(here('index.html')));
  app.get('/admin.html', (req, res) => res.sendFile(here('admin.html')));
  app.get('/config.js', (req, res) => res.sendFile(here('config.js')));

  const q = {
    user: db.prepare('SELECT * FROM users WHERE id=?'),
    upsert: db.prepare('INSERT INTO users(id,name,created_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name'),
    items: db.prepare('SELECT * FROM items WHERE user_id=? ORDER BY r DESC, pw DESC'),
    item: db.prepare('SELECT * FROM items WHERE id=? AND user_id=?'),
  };
  const outItem = (i) => ({ ...i, stats: JSON.parse(i.stats), equipped: !!i.equipped });
  const outUser = (u) => ({ id: u.id, name: u.name, coins: u.coins, xp: u.xp, xpNeed: xpNeed(u.lv), lv: u.lv, shards: u.shards, opened: u.opened });

  function giveXp(uid, n) {
    const u = q.user.get(uid); let { xp, lv } = u; xp += n;
    while (xp >= xpNeed(lv)) { xp -= xpNeed(lv); lv++; }
    db.prepare('UPDATE users SET xp=?, lv=? WHERE id=?').run(xp, lv, uid);
  }

  // --- авторизация + простой лимит запросов (1 действие / 250 мс на игрока)
  const last = new Map();
  const auth = (req, res, next) => {
    let u = null;
    const h = req.headers.authorization || '';
    if (h.startsWith('tma ')) u = verifyInitData(h.slice(4), token);
    else if (dev && req.headers['x-dev-user']) u = { id: Number(req.headers['x-dev-user']), first_name: 'Dev' };
    if (!u) return res.status(401).json({ error: 'auth' });
    q.upsert.run(u.id, u.username || u.first_name || String(u.id), Date.now());
    db.prepare('UPDATE users SET seen=? WHERE id=?').run(Date.now(), u.id);
    if (q.user.get(u.id).banned) return res.status(403).json({ error: 'banned' });
    if (req.method === 'POST') {
      const now = Date.now();
      if (now - (last.get(u.id) || 0) < 250) return res.status(429).json({ error: 'slow_down' });
      last.set(u.id, now);
    }
    req.uid = u.id; next();
  };
  const admin = (req, res, next) => (adminIds.includes(req.uid) ? next() : res.status(403).json({ error: 'forbidden' }));
  const wrap = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(e.status || 500).json({ error: e.message, ...(e.extra || {}) }); } };
  const fail = (msg, status = 400) => { throw Object.assign(new Error(msg), { status }); };

  app.use('/api', auth);
  app.use('/admin/api', auth, admin);

  app.get('/api/me', wrap((req) => ({
    user: outUser(q.user.get(req.uid)), items: q.items.all(req.uid).map(outItem),
    crates: getCrates(db).map(({ id, t, n, e, p, w }) => ({ id, t, n, e, p, w })), isAdmin: adminIds.includes(req.uid),
  })));

  app.post('/api/crate/open', wrap((req) => db.transaction(() => {
    const c = getCrates(db).find((x) => x.id === req.body.id) || fail('no_crate');
    const u = q.user.get(req.uid);
    if (u.coins < c.p) fail('no_money');
    const it = genItem(c);
    db.prepare('UPDATE users SET coins=coins-?, opened=opened+1 WHERE id=?').run(c.p, req.uid);
    const id = db.prepare('INSERT INTO items(user_id,cat,em,name,r,pw,stats,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(req.uid, it.cat, it.em, it.name, it.r, it.pw, JSON.stringify(it.s), Date.now()).lastInsertRowid;
    giveXp(req.uid, 3);
    logAct(db, req.uid, 'open', { crate: c.id, item: id, r: it.r });
    return { item: outItem(q.item.get(id, req.uid)), user: outUser(q.user.get(req.uid)) };
  })()));

  app.post('/api/item/sell', wrap((req) => db.transaction(() => {
    const it = q.item.get(req.body.id, req.uid) || fail('no_item');
    if (it.equipped) fail('equipped');
    db.prepare('DELETE FROM items WHERE id=?').run(it.id);
    db.prepare('UPDATE users SET coins=coins+? WHERE id=?').run(R[it.r].v, req.uid);
    logAct(db, req.uid, 'sell', { item: it.id, gain: R[it.r].v });
    return { user: outUser(q.user.get(req.uid)) };
  })()));

  app.post('/api/item/dismantle', wrap((req) => db.transaction(() => {
    const it = q.item.get(req.body.id, req.uid) || fail('no_item');
    if (it.equipped) fail('equipped');
    db.prepare('DELETE FROM items WHERE id=?').run(it.id);
    db.prepare('UPDATE users SET shards=shards+? WHERE id=?').run(SHARDS[it.r], req.uid);
    return { user: outUser(q.user.get(req.uid)) };
  })()));

  app.post('/api/item/equip', wrap((req) => db.transaction(() => {
    const it = q.item.get(req.body.id, req.uid) || fail('no_item');
    db.prepare('UPDATE items SET equipped=0 WHERE user_id=? AND cat=?').run(req.uid, it.cat);
    if (!it.equipped) db.prepare('UPDATE items SET equipped=1 WHERE id=?').run(it.id);
    return { items: q.items.all(req.uid).map(outItem) };
  })()));

  app.post('/api/bonus', wrap((req) => db.transaction(() => {
    const u = q.user.get(req.uid), wait = u.bonus_at + bonusCd * 1000 - Date.now();
    if (wait > 0) fail('wait_' + Math.ceil(wait / 1000));
    db.prepare('UPDATE users SET coins=coins+300, bonus_at=? WHERE id=?').run(Date.now(), req.uid);
    return { user: outUser(q.user.get(req.uid)) };
  })()));

  // ---------------- Облачное сохранение, настройки, подарки ----------------
  app.get('/api/config', wrap((req) => ({ crates: getCrates(db).map(({ id, p, w }) => ({ id, p, w })), ...getEvent(db), vipUntil: q.user.get(req.uid).vip_until, serverTime: Date.now() })));

  app.get('/api/save', wrap((req) => {
    const r = db.prepare('SELECT data FROM saves WHERE user_id=?').get(req.uid);
    return { data: r ? JSON.parse(r.data) : null };
  }));
  app.post('/api/save', wrap((req) => {
    const d = req.body.data;
    if (!d || typeof d !== 'object' || !Array.isArray(d.items) || d.items.length > 3000) fail('bad_save');
    const lv = Math.trunc(d.lv) || 1, raids = Math.trunc(d.raids) || 0, best = Math.trunc(d.best) || 0;
    if (lv < 1 || best < 0 || best > 11 || raids < 0) fail('bad_save');
    const has = db.prepare('SELECT 1 x FROM saves WHERE user_id=?').get(req.uid), prev = q.user.get(req.uid);
    // грубая защита рейтинга: нельзя «перепрыгнуть» уровень или число рейдов
    if (has ? (lv > prev.lv + 25 || raids > prev.raids + 5) : (lv > 60 || raids > 500)) fail('suspicious', 409);
    const json = JSON.stringify(d);
    if (json.length > 900000) fail('too_big');
    db.prepare('INSERT INTO saves(user_id,data,updated_at) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at').run(req.uid, json, Date.now());
    db.prepare('UPDATE users SET lv=?, xp=?, raids=?, best=?, power=? WHERE id=?').run(lv, Math.max(0, Math.trunc(d.xp) || 0), raids, best, heroPower(heroStats(d)), req.uid);
    return { ok: true };
  }));
  app.post('/api/gifts/claim', wrap((req) => db.transaction(() => {
    const g = db.prepare('SELECT id,coins,shards,ins,dc,note,item FROM gifts WHERE user_id=? AND claimed=0').all(req.uid).map((x) => ({ ...x, item: x.item ? JSON.parse(x.item) : undefined }));
    db.prepare('UPDATE gifts SET claimed=1 WHERE user_id=? AND claimed=0').run(req.uid);
    return { gifts: g };
  })()));

  // ---------------- Пульс: игра раз в несколько секунд узнаёт о подарках, объявлениях, чате и боссе ----------------
  app.get('/api/pulse', wrap((req) => {
    finalize(db);
    const ev = getEvent(db), b = getBoss(db);
    return {
      announce: ev.announce, xpMul: ev.xpMul, vipUntil: q.user.get(req.uid).vip_until,
      online: db.prepare('SELECT COUNT(*) n FROM users WHERE seen>?').get(Date.now() - 45000).n,
      gifts: db.prepare('SELECT COUNT(*) n FROM gifts WHERE user_id=? AND claimed=0').get(req.uid).n,
      chatMax: db.prepare('SELECT COALESCE(MAX(id),0) m FROM chat WHERE deleted=0').get().m,
      crates: getCrates(db).map(({ id, p, w }) => ({ id, p, w })),
      boss: b && b.status === 'active' ? { id: b.id, name: b.name, emoji: b.emoji, hp: b.hp, maxHp: b.maxHp, endsAt: b.endsAt } : null,
    };
  }));

  // ---------------- Мировой босс ----------------
  app.get('/api/boss', wrap((req) => bossState(db, req.uid)));
  app.post('/api/boss/hit', wrap((req) => hitBoss(db, req.uid)));

  // ---------------- ПвП ----------------
  const pvpMe = (uid) => { const u = q.user.get(uid); return { pvp: u.pvp, w: u.pvp_w, l: u.pvp_l, power: u.power, left: Math.max(0, u.pvp_at + PVP_COOLDOWN_MS - Date.now()) }; };
  app.get('/api/pvp/opponents', wrap((req) => {
    const me = q.user.get(req.uid), now = Date.now();
    const rows = db.prepare('SELECT id,name,lv,power,pvp,seen,vip_until FROM users WHERE id!=? AND banned=0 AND power>0 ORDER BY ABS(power-?) LIMIT 20').all(req.uid, me.power);
    for (let i = rows.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rows[i], rows[j]] = [rows[j], rows[i]]; }
    return { me: pvpMe(req.uid), opponents: rows.slice(0, 6).map((r) => ({ id: r.id, name: r.name, lv: r.lv, power: r.power, pvp: r.pvp, online: now - r.seen < 45000, vip: r.vip_until > now })) };
  }));
  app.post('/api/pvp/fight', wrap((req) => db.transaction(() => {
    const now = Date.now(), me = q.user.get(req.uid), opp = q.user.get(Number(req.body.id));
    if (!opp || opp.banned || opp.id === req.uid) fail('no_user', 404);
    if (now - me.pvp_at < PVP_COOLDOWN_MS) throw Object.assign(new Error('cooldown'), { status: 429, extra: { left: me.pvp_at + PVP_COOLDOWN_MS - now } });
    const sa = db.prepare('SELECT data FROM saves WHERE user_id=?').get(me.id), sb = db.prepare('SELECT data FROM saves WHERE user_id=?').get(opp.id);
    if (!sa || !sb) fail('no_save');
    const A = heroStats(JSON.parse(sa.data)), B = heroStats(JSON.parse(sb.data)), r = simulate(A, B);
    const delta = eloDelta(me.pvp, opp.pvp, r.win), trophies = Math.max(0, me.pvp + delta);
    db.prepare('UPDATE users SET pvp=?, pvp_w=pvp_w+?, pvp_l=pvp_l+?, pvp_at=? WHERE id=?').run(trophies, r.win ? 1 : 0, r.win ? 0 : 1, now, me.id);
    const coins = r.win ? Math.round(400 * (1 + opp.lv / 4)) : 80;
    grantProducts(db, me.id, { coins }, r.win ? `ПвП: победа над ${opp.name}` : `ПвП: поражение (${opp.name})`, now);
    logAct(db, me.id, 'pvp', { opp: opp.id, win: r.win, delta });
    return { win: r.win, delta, trophies, coins, log: r.log, maxA: r.maxA, maxB: r.maxB, me: { name: me.name }, opp: { name: opp.name, lv: opp.lv, vip: opp.vip_until > now } };
  })()));

  // ---------------- Магазин за Telegram Stars ----------------
  app.get('/api/shop', wrap((req) => ({
    enabled: !!invoices, vipUntil: q.user.get(req.uid).vip_until,
    items: Object.entries(SKUS).map(([id, s]) => ({ id, emoji: s.emoji, title: s.title, desc: s.desc, stars: s.stars })),
  })));
  app.post('/api/shop/buy', async (req, res) => {
    try {
      if (!invoices) fail('shop_off', 503);
      const sku = String(req.body.sku || '');
      if (!SKUS[sku]) fail('no_sku', 404);
      if (req.body.mode === 'chat') { await invoices.chat(req.uid, sku); return res.json({ sent: true }); }
      res.json({ link: await invoices.link(req.uid, sku) });
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'invoice_failed' }); }
  });

  // ---------------- Профиль игрока ----------------
  app.get('/api/profile', wrap((req) => {
    const id = Number(req.query.id) || req.uid, u = q.user.get(id);
    if (!u || u.banned) fail('no_user', 404);
    const sv = db.prepare('SELECT data FROM saves WHERE user_id=?').get(id), S = sv ? JSON.parse(sv.data) : {};
    const items = Array.isArray(S.items) ? S.items : [], eq = S.eq || {}, cl = (n, a, b) => Math.min(b, Math.max(a, Number(n) | 0));
    const slot = (c) => {
      const x = items.find((i) => i && i.id === eq[c]);
      return x ? { em: String(x.em || '').slice(0, 4), name: String(x.name || '').slice(0, 60), r: cl(x.r, 0, 11), up: cl(x.up, 0, 999), fg: cl(x.fg, 0, 99), en: x.en ? String(x.en).slice(0, 20) : '',
        s: Object.fromEntries(Object.entries(x.s && typeof x.s === 'object' ? x.s : {}).filter((e) => typeof e[1] === 'number').slice(0, 10)) } : null;
    };
    const pet = (Array.isArray(S.pets) ? S.pets : []).find((p) => p && p.id === S.pq);
    return { id, name: u.name, lv: u.lv, raids: u.raids, best: u.best, me: id === req.uid, online: Date.now() - u.seen < 45000, seen: u.seen,
      vip: u.vip_until > Date.now(), pvp: u.pvp, pvpW: u.pvp_w, pvpL: u.pvp_l,
      slots: { weapon: slot('weapon'), armor: slot('armor'), artifact: slot('artifact') }, pet: pet ? { k: cl(pet.k, 0, 7), r: cl(pet.r, 0, 11) } : null,
      col: Math.min(500, Object.keys(S.col || {}).length), ach: Math.min(50, Object.keys(S.ach || {}).length), runes: Math.min(999, (S.runes || []).length), opened: cl(S.opened, 0, 1e9) };
  }));

  // ---------------- Рейтинг ----------------
  const ORDER = { lv: 'lv DESC, xp DESC', raids: 'raids DESC, lv DESC', best: 'best DESC, lv DESC', pvp: 'pvp DESC, lv DESC' };
  app.get('/api/rating', wrap((req) => {
    const by = ORDER[req.query.by] ? req.query.by : 'lv';
    const rows = db.prepare(`SELECT id,name,lv,raids,best,seen,pvp,vip_until FROM users WHERE banned=0 AND id IN (SELECT user_id FROM saves) ORDER BY ${ORDER[by]} LIMIT 1000`).all();
    const me = rows.findIndex((r) => r.id === req.uid);
    const now = Date.now();
    return { by, myRank: me < 0 ? null : me + 1, online: db.prepare('SELECT COUNT(*) n FROM users WHERE seen>?').get(now - 45000).n, top: rows.slice(0, 50).map((r, i) => ({ rank: i + 1, id: r.id, name: r.name, lv: r.lv, raids: r.raids, best: r.best, pvp: r.pvp, vip: r.vip_until > now, online: now - r.seen < 45000, me: r.id === req.uid })) };
  }));

  // ---------------- Общий чат (опрос раз в несколько секунд) ----------------
  const URL_RE = /(https?:\/\/|t\.me|www\.|@\w{4,}|\.(com|ru|org|net|io|me|xyz)\b)/i;
  app.get('/api/chat', wrap((req) => {
    const after = Number(req.query.after) || 0;
    const rows = after
      ? db.prepare('SELECT c.id,c.user_id,c.name,c.text,c.ts,u.seen,u.vip_until FROM chat c LEFT JOIN users u ON u.id=c.user_id WHERE c.id>? AND c.deleted=0 ORDER BY c.id LIMIT 100').all(after)
      : db.prepare('SELECT * FROM (SELECT c.id,c.user_id,c.name,c.text,c.ts,u.seen,u.vip_until FROM chat c LEFT JOIN users u ON u.id=c.user_id WHERE c.deleted=0 ORDER BY c.id DESC LIMIT 50) ORDER BY id').all();
    const now = Date.now();
    return { messages: rows.map((m) => ({ id: m.id, uid: m.user_id, name: m.name, text: m.text, ts: m.ts, mine: m.user_id === req.uid, online: now - (m.seen || 0) < 45000, vip: (m.vip_until || 0) > now })) };
  }));
  app.post('/api/chat', wrap((req) => db.transaction(() => {
    const text = String(req.body.text || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 200) fail('bad_text');
    if (URL_RE.test(text)) fail('no_links');
    const u = q.user.get(req.uid), now = Date.now();
    if (u.muted_until > now) fail('muted');
    if (now - u.chat_at < 3000) fail('slow_down', 429);
    db.prepare('UPDATE users SET chat_at=? WHERE id=?').run(now, req.uid);
    const id = db.prepare('INSERT INTO chat(user_id,name,text,ts) VALUES(?,?,?,?)').run(req.uid, String(u.name).slice(0, 24), text, now).lastInsertRowid;
    return { id };
  })()));

  // ---------------- Админка ----------------
  app.get('/admin/api/stats', wrap(() => ({
    users: db.prepare('SELECT COUNT(*) n FROM users').get().n,
    coins: db.prepare('SELECT COALESCE(SUM(coins),0) n FROM users').get().n,
    items: db.prepare('SELECT COUNT(*) n FROM items').get().n,
    opened: db.prepare('SELECT COALESCE(SUM(opened),0) n FROM users').get().n,
    top: db.prepare('SELECT id,name,lv,coins FROM users ORDER BY lv DESC, xp DESC LIMIT 10').all(),
    log: db.prepare('SELECT * FROM log ORDER BY id DESC LIMIT 20').all(),
    crates: getCrates(db),
  })));
  // Любой «донат» можно выдать вручную: монеты, осколки, страховки ракеты, уникальные ящики, VIP. userId: число или 'all' / 'me'
  app.post('/admin/api/grant', wrap((req) => {
    const b = req.body;
    const ids = b.userId === 'all' ? db.prepare('SELECT id FROM users WHERE banned=0').all().map((r) => r.id) : [b.userId === 'me' ? req.uid : Number(b.userId)];
    if (b.userId !== 'all' && !q.user.get(ids[0])) fail('no_user', 404);
    const g = { coins: b.coins, shards: b.shards, ins: b.ins, dc: b.dc, vipDays: b.vipDays };
    db.transaction(() => ids.forEach((id) => grantProducts(db, id, g, b.note || 'Подарок от администрации')))();
    logAct(db, ids[0], 'admin_grant', { by: req.uid, to: b.userId, ...g });
    return { recipients: ids.length };
  }));
  app.post('/admin/api/ban', wrap((req) => {
    db.prepare('UPDATE users SET banned=? WHERE id=?').run(req.body.banned ? 1 : 0, req.body.userId);
    logAct(db, req.body.userId, 'admin_ban', { by: req.uid, banned: !!req.body.banned });
    return { ok: true };
  }));
  app.post('/admin/api/crate', wrap((req) => {
    const { id, p, w } = req.body, patch = {};
    if (!getCrates(db).some((c) => c.id === id)) fail('no_crate', 404);
    if (p !== undefined) { if (!(p >= 0)) fail('bad_price'); patch.p = Math.round(p); }
    if (w !== undefined) { if (!Array.isArray(w) || w.length !== 7 || w.some((x) => !(x >= 0))) fail('bad_weights'); patch.w = w; }
    setCrateOverride(db, id, patch);
    logAct(db, req.uid, 'admin_crate', { id, ...patch });
    return { crates: getCrates(db) };
  }));
  // Подарок-предмет: себе ('me'), одному игроку (его ID) или всем ('all')
  app.post('/admin/api/giftitem', wrap((req) => {
    const { target, qty = 1, note } = req.body, proto = buildCustomItem(req.body.item || {});
    let ids;
    if (target === 'all') ids = db.prepare('SELECT id FROM users WHERE banned=0').all().map((r) => r.id);
    else { const id = target === 'me' ? req.uid : Number(target); if (!q.user.get(id)) fail('no_user', 404); ids = [id]; }
    const n = Math.max(1, Math.min(20, Math.trunc(qty) || 1)), js = JSON.stringify(proto), now = Date.now();
    const nt = String(note || 'Подарок от администрации').slice(0, 80), ins = db.prepare('INSERT INTO gifts(user_id,coins,shards,note,item,created_at) VALUES(?,?,?,?,?,?)');
    db.transaction(() => { for (const id of ids) for (let i = 0; i < n; i++) ins.run(id, 0, 0, nt, js, now); })();
    logAct(db, req.uid, 'admin_giftitem', { target: String(target), name: proto.name, r: proto.r, qty: n, recipients: ids.length });
    return { recipients: ids.length, qty: n, item: proto };
  }));
  app.get('/admin/api/players', wrap((req) => {
    const s = String(req.query.search || '').trim(), like = `%${s}%`;
    return { players: db.prepare(`SELECT u.id,u.name,u.lv,u.raids,u.best,u.banned,u.muted_until,u.vip_until,u.pvp,(SELECT updated_at FROM saves WHERE user_id=u.id) seen
      FROM users u WHERE (?='' OR CAST(u.id AS TEXT)=? OR u.name LIKE ?) ORDER BY u.lv DESC LIMIT 100`).all(s, s, like) };
  }));
  app.post('/admin/api/event', wrap((req) => {
    const xpMul = Number(req.body.xpMul || 1);
    if (!(xpMul >= 1 && xpMul <= 10)) fail('bad_xpMul');
    setEvent(db, { announce: String(req.body.announce || '').slice(0, 200), xpMul });
    logAct(db, req.uid, 'admin_event', req.body);
    return getEvent(db);
  }));
  app.get('/admin/api/boss', wrap((req) => ({ ...bossState(db, req.uid), raw: getBoss(db) })));
  app.post('/admin/api/boss/spawn', wrap((req) => { const b = spawnBoss(db, req.body); logAct(db, req.uid, 'admin_boss_spawn', { name: b.name, hp: b.maxHp }); return { boss: b }; }));
  app.post('/admin/api/boss/stop', wrap((req) => { logAct(db, req.uid, 'admin_boss_stop', {}); return { boss: stopBoss(db) }; }));
  app.post('/admin/api/mute', wrap((req) => {
    const until = Date.now() + Math.max(0, Number(req.body.minutes) || 0) * 60000;
    db.prepare('UPDATE users SET muted_until=? WHERE id=?').run(until, req.body.userId);
    logAct(db, req.body.userId, 'admin_mute', { by: req.uid, minutes: req.body.minutes });
    return { ok: true };
  }));
  app.get('/admin/api/chat', wrap(() => ({ messages: db.prepare('SELECT id,user_id,name,text,ts FROM chat WHERE deleted=0 ORDER BY id DESC LIMIT 100').all() })));
  app.post('/admin/api/chat/delete', wrap((req) => { db.prepare('UPDATE chat SET deleted=1 WHERE id=?').run(req.body.id); return { ok: true }; }));
  app.post('/admin/api/broadcast', async (req, res) => {
    const text = String(req.body.text || '').slice(0, 1000);
    if (!text) return res.status(400).json({ error: 'empty' });
    logAct(db, req.uid, 'admin_broadcast', { text });
    res.json({ recipients: await broadcast(text) });
  });
  return app;
}
