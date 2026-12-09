import fs from 'node:fs';
import zlib from 'node:zlib';
import { InputFile } from 'grammy';

const API = 'https://api.telegram.org';

/**
 * Если файла базы нет (хостинг стёр диск), берём последнюю копию из закреплённого сообщения в чате с админом.
 * Возвращает 'exists' | 'restored' | 'none' | 'error'.
 */
export async function restoreFromTelegram({ token, chatId, file, api = API, log = console.log, retries = 3 }) {
  if (fs.existsSync(file)) return 'exists';
  for (let i = 0; i < retries; i++) {
    try {
      const chat = await (await fetch(`${api}/bot${token}/getChat?chat_id=${chatId}`)).json();
      if (!chat.ok) throw new Error(chat.description || 'getChat');
      const doc = chat.result.pinned_message && chat.result.pinned_message.document;
      if (!doc) { log('Резервной копии в Telegram пока нет'); return 'none'; }
      const f = await (await fetch(`${api}/bot${token}/getFile?file_id=${encodeURIComponent(doc.file_id)}`)).json();
      if (!f.ok) throw new Error(f.description || 'getFile');
      const res = await fetch(`${api}/file/bot${token}/${f.result.file_path}`);
      const buf = zlib.gunzipSync(Buffer.from(await res.arrayBuffer()));
      fs.writeFileSync(file, buf);
      log(`База восстановлена из Telegram (${buf.length} байт)`);
      return 'restored';
    } catch (e) { log('Восстановление: ' + e.message); await new Promise((r) => setTimeout(r, 1500)); }
  }
  return 'error';
}

/** Копия базы в Telegram: одно закреплённое сообщение, файл в нём обновляется. */
export function startBackups({ bot, db, chatId, file, intervalMs = 120000, log = console.log }) {
  let last = -1, msgId = null, busy = false;
  const tmp = file + '.bak';
  bot.api.getChat(chatId).then((c) => { if (c.pinned_message && c.pinned_message.document && c.pinned_message.from && c.pinned_message.from.is_bot) msgId = c.pinned_message.message_id; }).catch(() => {});
  async function run(force = false) {
    const ch = db.prepare('SELECT total_changes() t').get().t;
    if (busy || (!force && ch === last)) return;
    busy = true;
    try {
      db.exec('DELETE FROM log WHERE id < (SELECT COALESCE(MAX(id),0)-3000 FROM log); DELETE FROM chat WHERE id < (SELECT COALESCE(MAX(id),0)-1000 FROM chat);');
      await db.backup(tmp);
      const buf = zlib.gzipSync(fs.readFileSync(tmp)); fs.unlinkSync(tmp);
      if (buf.length > 19e6) { log('Копия слишком большая'); return; }
      const media = new InputFile(buf, 'game.db.gz'), caption = '💾 Копия базы ' + new Date().toISOString();
      if (msgId) { try { await bot.api.editMessageMedia(chatId, msgId, { type: 'document', media, caption }); last = ch; return; } catch { msgId = null; } }
      const m = await bot.api.sendDocument(chatId, new InputFile(buf, 'game.db.gz'), { caption });
      msgId = m.message_id;
      await bot.api.pinChatMessage(chatId, msgId, { disable_notification: true });
      last = ch;
    } catch (e) { log('Ошибка копии: ' + e.message); } finally { busy = false; }
  }
  const t = setInterval(run, intervalMs); t.unref();
  return { run, stop: () => clearInterval(t) };
}
