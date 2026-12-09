import { Bot, InlineKeyboard } from 'grammy';
import { SKUS, fulfill, parsePayload } from './shop.js';

export function createBot({ token, baseUrl, gameUrl, adminIds, db, onPaid = () => {} }) {
  const bot = new Bot(token);
  const play = new InlineKeyboard().webApp('🎮 Играть', gameUrl || baseUrl);
  bot.command('start', (ctx) => ctx.reply('📦 Лутбокс: открывай ящики, собирай экипировку и ходи в рейды!', { reply_markup: play }));
  bot.command('admin', (ctx) => {
    if (!adminIds.includes(ctx.from.id)) return;
    return ctx.reply('Админ-панель', { reply_markup: new InlineKeyboard().webApp('🛠 Открыть', baseUrl + '/admin.html') });
  });

  // ---- Telegram Stars: счёт создаётся прямо в игре (ссылкой) или присылается в чат
  const prices = (sku) => [{ label: SKUS[sku].title.slice(0, 32), amount: SKUS[sku].stars }];
  const invoices = {
    link: (uid, sku) => bot.api.raw.createInvoiceLink({ title: SKUS[sku].title, description: SKUS[sku].desc, payload: `${sku}:${uid}`, currency: 'XTR', prices: prices(sku) }),
    chat: (uid, sku) => bot.api.raw.sendInvoice({ chat_id: uid, title: SKUS[sku].title, description: SKUS[sku].desc, payload: `${sku}:${uid}`, currency: 'XTR', prices: prices(sku) }),
  };
  bot.on('pre_checkout_query', async (ctx) => {
    const q = ctx.preCheckoutQuery, p = parsePayload(q.invoice_payload);
    const ok = p && SKUS[p.sku] && p.uid === ctx.from.id && q.currency === 'XTR' && q.total_amount === SKUS[p.sku].stars;
    await ctx.answerPreCheckoutQuery(!!ok, ok ? undefined : 'Не удалось проверить заказ');
  });
  bot.on('message:successful_payment', async (ctx) => {
    const sp = ctx.message.successful_payment, p = parsePayload(sp.invoice_payload);
    if (!p || p.uid !== ctx.from.id) return;
    const r = fulfill(db, ctx.from.id, p.sku, sp.total_amount, sp.telegram_payment_charge_id);
    onPaid();
    await ctx.reply(r.dup ? 'Этот платёж уже обработан.' : `✅ Спасибо! «${r.title}» зачислено. Откройте игру: подарок придёт за несколько секунд.`);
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
  return { bot, broadcast, invoices };
}
