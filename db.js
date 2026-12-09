import Database from 'better-sqlite3';
import { DEFAULT_CRATES } from './game.js';

export function openDb(file) {
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.exec(`
  CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT, coins INTEGER DEFAULT 600, xp INTEGER DEFAULT 0, lv INTEGER DEFAULT 1,
    shards INTEGER DEFAULT 0, opened INTEGER DEFAULT 0, bonus_at INTEGER DEFAULT 0, banned INTEGER DEFAULT 0, created_at INTEGER);
  CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, cat TEXT, em TEXT, name TEXT, r INTEGER, pw INTEGER,
    stats TEXT, equipped INTEGER DEFAULT 0, created_at INTEGER);
  CREATE INDEX IF NOT EXISTS items_user ON items(user_id);
  CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE IF NOT EXISTS saves(user_id INTEGER PRIMARY KEY, data TEXT, updated_at INTEGER);
  CREATE TABLE IF NOT EXISTS gifts(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, coins INTEGER DEFAULT 0, shards INTEGER DEFAULT 0, note TEXT, claimed INTEGER DEFAULT 0, created_at INTEGER);
  CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, name TEXT, text TEXT, ts INTEGER, deleted INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS boss_dmg(boss_id INTEGER, user_id INTEGER, damage INTEGER DEFAULT 0, hits INTEGER DEFAULT 0, PRIMARY KEY(boss_id,user_id));
  CREATE TABLE IF NOT EXISTS payments(charge_id TEXT PRIMARY KEY, user_id INTEGER, sku TEXT, stars INTEGER, ts INTEGER);
  CREATE TABLE IF NOT EXISTS log(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT, data TEXT, ts INTEGER);
  `);
  for (const c of ['raids INTEGER DEFAULT 0', 'best INTEGER DEFAULT 0', 'muted_until INTEGER DEFAULT 0', 'chat_at INTEGER DEFAULT 0', 'boss_at INTEGER DEFAULT 0', 'seen INTEGER DEFAULT 0', 'vip_until INTEGER DEFAULT 0', 'pvp INTEGER DEFAULT 1000', 'pvp_w INTEGER DEFAULT 0', 'pvp_l INTEGER DEFAULT 0', 'pvp_at INTEGER DEFAULT 0', 'power INTEGER DEFAULT 0']) {
    try { db.exec('ALTER TABLE users ADD COLUMN ' + c); } catch { /* колонка уже есть */ }
  }
  for (const c of ['item TEXT', 'ins INTEGER DEFAULT 0', 'dc INTEGER DEFAULT 0']) { try { db.exec('ALTER TABLE gifts ADD COLUMN ' + c); } catch { /* уже есть */ } }
  return db;
}

export function getEvent(db) {
  const row = db.prepare('SELECT value FROM config WHERE key=?').get('event');
  return { announce: '', xpMul: 1, ...(row ? JSON.parse(row.value) : {}) };
}
export function setEvent(db, ev) {
  db.prepare('INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('event', JSON.stringify(ev));
}

/** Ящики с учётом правок из админки. */
export function getCrates(db) {
  const row = db.prepare('SELECT value FROM config WHERE key=?').get('crates');
  const ov = row ? JSON.parse(row.value) : {};
  return DEFAULT_CRATES.map((c) => ({ ...c, ...(ov[c.id] || {}) }));
}
export function setCrateOverride(db, id, patch) {
  const row = db.prepare('SELECT value FROM config WHERE key=?').get('crates');
  const ov = row ? JSON.parse(row.value) : {};
  ov[id] = { ...(ov[id] || {}), ...patch };
  db.prepare('INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('crates', JSON.stringify(ov));
}
export const logAct = (db, uid, action, data) => db.prepare('INSERT INTO log(user_id,action,data,ts) VALUES(?,?,?,?)').run(uid, action, JSON.stringify(data ?? {}), Date.now());
