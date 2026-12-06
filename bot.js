import { Bot, InlineKeyboard } from 'grammy';

export function createBot({ token, baseUrl, gameUrl, adminIds, db }) {
  const bot = new Bot(token);
  const play = new InlineKeyboard().webApp('🎮 Играть', gameUrl || baseUrl);
  bot.command('start', (ctx) => ctx.reply('📦 Лутбокс: открывай ящики, собирай экипировку и ходи в рейды!', { reply_markup: play }));
  bot.command('admin', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    return ctx.reply('Админ-панель', { reply_markup: new InlineKeyboard().webApp('🛠 Открыть', baseUrl + '/admin.html') });
  });

  /** Рассылка с паузой (лимит Telegram ~30 сообщений/сек). Запускается в фоне. */
  async function broadcast(text) {
    const ids = db.prepare('SELECT id FROM users WHERE banned=0').all().map((r) => r.id);
    (async () => {
      for (const id of ids) {
        try { await bot.api.sendMessage(id, text); } catch { /* пользователь заблокировал бота */ }
        await new Promise((r) => setTimeout(r, 50));
      }
    })();
    return ids.length;
  }
  return { bot, broadcast };
}
