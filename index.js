import fs from 'node:fs';
// Читаем .env, если он есть (на хостингах переменные задаются в настройках, там файла нет)
try {
  for (const l of fs.readFileSync('.env', 'utf8').split('\n')) {
    const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
  }
} catch { /* файла нет, это нормально */ }
import { openDb } from './db.js';
import { createApp } from './server.js';
import { createBot } from './bot.js';
import { restoreFromTelegram, startBackups } from './backup.js';

const env = process.env;
const dev = env.DEV === '1';
const adminIds = (env.ADMIN_IDS || '').split(',').map((s) => Number(s.trim())).filter(Boolean);
const file = env.DB_FILE || 'game.db';
const backupChat = Number(env.BACKUP_CHAT) || adminIds[0];

// Если хостинг стёр диск, возвращаем базу из последней копии в Telegram (чат с админом)
let restore = 'none';
if (!dev && env.BOT_TOKEN && backupChat) restore = await restoreFromTelegram({ token: env.BOT_TOKEN, chatId: backupChat, file });
const db = openDb(file);

let broadcast = async () => 0, bot = null, invoices = null, backup = null;
if (!dev) {
  if (!env.BOT_TOKEN || !env.BASE_URL) throw new Error('Заполните BOT_TOKEN и BASE_URL в .env');
  ({ bot, broadcast, invoices } = createBot({ token: env.BOT_TOKEN, baseUrl: env.BASE_URL, gameUrl: env.GAME_URL, adminIds, db, onPaid: () => backup && backup.run(true) }));
  // не перезаписываем копию, если восстановление не удалось (иначе можно затереть хорошую копию пустой базой)
  if (backupChat && restore !== 'error') backup = startBackups({ bot, db, chatId: backupChat, file });
  else console.log('Резервные копии отключены: ' + (backupChat ? 'не удалось восстановить базу' : 'не задан чат (ADMIN_IDS или BACKUP_CHAT)'));
}
const app = createApp({ db, token: env.BOT_TOKEN || 'dev', adminIds: dev ? [1] : adminIds, bonusCd: Number(env.BONUS_COOLDOWN_SEC || 300), dev, broadcast, invoices, allowOrigin: env.ALLOWED_ORIGIN || '*' });
app.listen(env.PORT || 3000, () => console.log(`Сервер: http://localhost:${env.PORT || 3000} ${dev ? '(DEV, без Telegram)' : ''}`));
if (bot) bot.start({ onStart: (me) => console.log('Бот запущен: @' + me.username) });

// Перед выключением (хостинг усыпляет сервис) успеваем сохранить копию
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => { try { if (backup) await Promise.race([backup.run(true), new Promise((r) => setTimeout(r, 8000))]); } finally { process.exit(0); } });
}
