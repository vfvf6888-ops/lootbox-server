// Быстрая проверка сервера без Telegram (DEV-режим) + проверка подписи initData.
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';
import { verifyInitData } from '../src/auth.js';

const token = '123:TEST';
function sign(user, authDate = Math.floor(Date.now() / 1000)) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: 'AAA', user: JSON.stringify(user) });
  const str = [...p.entries()].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(str).digest('hex'));
  return p.toString();
}
assert.equal(verifyInitData(sign({ id: 5 }), token).id, 5, 'валидная подпись');
assert.equal(verifyInitData(sign({ id: 5 }).replace('hash=', 'hash=00'), token), null, 'подделка');
assert.equal(verifyInitData(sign({ id: 5 }, 1000), token), null, 'устаревшая');

const db = openDb(':memory:');
const app = createApp({ db, token, adminIds: [7], bonusCd: 300, dev: false });
const srv = app.listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const call = async (path, uid, body) => {
  const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', Authorization: 'tma ' + sign({ id: uid, first_name: 'U' + uid }) }, body: body && JSON.stringify(body) });
  return { s: r.status, j: await r.json() };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let r = await call('/api/me', 1); assert.equal(r.s, 200); assert.equal(r.j.user.coins, 600);
assert.equal((await fetch(base + '/api/me')).status, 401, 'без авторизации');
r = await call('/api/crate/open', 1, { id: 'w1' }); assert.equal(r.s, 200); assert.equal(r.j.user.coins, 500); assert.ok(r.j.item.stats.wt);
const itemId = r.j.item.id; await wait(300);
r = await call('/api/item/equip', 1, { id: itemId }); assert.equal(r.j.items[0].equipped, true); await wait(300);
r = await call('/api/item/sell', 1, { id: itemId }); assert.equal(r.s, 400, 'надетый не продать'); await wait(300);
r = await call('/api/item/equip', 1, { id: itemId }); await wait(300);
r = await call('/api/item/sell', 1, { id: itemId }); assert.equal(r.s, 200); assert.ok(r.j.user.coins > 500); await wait(300);
r = await call('/api/crate/open', 1, { id: 'w4' }); assert.equal(r.j.error, 'no_money'); await wait(300);
r = await call('/api/bonus', 1, {}); assert.equal(r.s, 200); await wait(300);
r = await call('/api/bonus', 1, {}); assert.ok(r.j.error.startsWith('wait_'), 'кулдаун бонуса'); await wait(300);
r = await call('/admin/api/stats', 1); assert.equal(r.s, 403, 'не админ');
r = await call('/admin/api/stats', 7); assert.equal(r.s, 200);
r = await call('/admin/api/crate', 7, { id: 'w1', p: 50, w: [0, 0, 0, 0, 0, 0, 100] }); assert.equal(r.s, 200); await wait(300);
r = await call('/api/crate/open', 1, { id: 'w1' }); assert.equal(r.j.item.r, 6, 'админ изменил шансы'); await wait(300);
r = await call('/admin/api/grant', 7, { userId: 1, coins: 1000 }); assert.equal(r.s, 200);

// ---- сохранение, рейтинг, чат, подарки, события
r = await call('/api/config', 2); assert.equal(r.s, 200); assert.ok(r.j.crates.length >= 10);
await wait(300);
const save1 = { lv: 3, xp: 5, raids: 1, best: 2, coins: 100, items: [] };
r = await call('/api/save', 2, { data: save1 }); assert.equal(r.s, 200); await wait(300);
r = await call('/api/save', 2, { data: { ...save1, lv: 40 } }); assert.equal(r.s, 409, 'скачок уровня отклонён'); await wait(300);
r = await call('/api/save', 2); assert.equal(r.j.data.lv, 3);
r = await call('/api/rating?by=lv', 2); assert.equal(r.j.myRank, 1); assert.equal(r.j.top[0].me, true);
await wait(300);
r = await call('/api/chat', 2, { text: 'Привет всем!' }); assert.equal(r.s, 200); await wait(300);
r = await call('/api/chat', 2, { text: 'ещё одно' }); assert.equal(r.j.error, 'slow_down'); await wait(300);
r = await call('/api/chat', 2, { text: 'зайди на t.me/scam' }); assert.equal(r.j.error, 'no_links'); await wait(300);
r = await call('/api/chat?after=0', 2); assert.equal(r.j.messages.length, 1); assert.equal(r.j.messages[0].mine, true);
const mid = r.j.messages[0].id;
r = await call('/admin/api/mute', 7, { userId: 2, minutes: 10 }); assert.equal(r.s, 200); await wait(3100);
r = await call('/api/chat', 2, { text: 'меня заглушили' }); assert.equal(r.j.error, 'muted'); await wait(300);
r = await call('/admin/api/chat/delete', 7, { id: mid }); await wait(300);
r = await call('/api/chat', 2); assert.equal(r.j.messages.length, 0, 'удалённое сообщение скрыто'); await wait(300);
r = await call('/admin/api/grant', 7, { userId: 2, coins: 500, shards: 5, note: 'тест' }); await wait(300);
r = await call('/api/gifts/claim', 2, {}); assert.equal(r.j.gifts[0].coins, 500); await wait(300);
r = await call('/api/gifts/claim', 2, {}); assert.equal(r.j.gifts.length, 0, 'подарок выдаётся один раз'); await wait(300);
r = await call('/admin/api/event', 7, { announce: 'x2 опыт!', xpMul: 2 }); assert.equal(r.s, 200);
r = await call('/api/config', 2); assert.equal(r.j.xpMul, 2); assert.equal(r.j.announce, 'x2 опыт!');
r = await call('/admin/api/players?search=U2', 7); assert.equal(r.j.players.length, 1);
console.log('✅ все проверки пройдены'); srv.close(); process.exit(0);
