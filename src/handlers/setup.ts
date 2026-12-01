import { Composer, type Context } from 'grammy';
import type { Household } from '../db/schema.js';
import { parseCurrency, parseTimezone } from '../domain/currency.js';
import { esc } from '../domain/formatting.js';
import { setHouseholdCurrency, setHouseholdTimezone } from '../services/households.js';
import { balanceView, householdTz } from '../services/render.js';
import { householdOf } from './context.js';
import { completeOnboarding, currencyKeyboard, currencyLabel } from './onboarding.js';

export const setupComposer = new Composer();

const OTHER_CURRENCY_HINT =
  'Напиши код валюты, например <code>/currency CHF</code> или <code>/currency PLN</code>.';

/** Returns a reason the currency cannot change now, or null. */
async function currencyChangeBlocker(household: Household): Promise<string | null> {
  if (household.kind === 'personal') return null;
  const { transfers } = await balanceView(household.id);
  return transfers.length > 0
    ? 'Сначала рассчитайтесь (/settle) — иначе долги окажутся в двух валютах сразу.'
    : null;
}

async function applyCurrency(ctx: Context, household: Household, code: string): Promise<void> {
  if (!household.currency) {
    await completeOnboarding(ctx.api, household, code);
    return;
  }
  if (household.currency === code) {
    await ctx.reply(`Уже считаем в ${currencyLabel(code)}.`);
    return;
  }
  const blocker = await currencyChangeBlocker(household);
  if (blocker) {
    await ctx.reply(blocker);
    return;
  }
  await setHouseholdCurrency(household.id, code, householdTz(household));
  await ctx.reply(
    `Валюта: ${currencyLabel(code)} ✅ Новые записи — в ней, старые остаются в своей валюте.`,
  );
}

setupComposer.command('currency', async (ctx) => {
  const household = await householdOf(ctx);
  const arg = ctx.match.trim();
  if (!arg) {
    const current = household.currency
      ? `Сейчас считаем в ${currencyLabel(household.currency)}. Выбери новую валюту:`
      : 'В какой валюте считаем?';
    await ctx.reply(current, { reply_markup: currencyKeyboard() });
    return;
  }
  const code = parseCurrency(arg);
  if (!code) {
    await ctx.reply(`Не понял валюту. ${OTHER_CURRENCY_HINT}`, { parse_mode: 'HTML' });
    return;
  }
  await applyCurrency(ctx, household, code);
});

setupComposer.callbackQuery('cur:other', async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.reply(OTHER_CURRENCY_HINT, { parse_mode: 'HTML' });
});

setupComposer.callbackQuery(/^cur:([A-Z]{3})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const household = await householdOf(ctx);
  const code = ctx.match[1]!;
  await ctx.editMessageReplyMarkup().catch(() => {});
  await applyCurrency(ctx, household, code);
});

setupComposer.command('timezone', async (ctx) => {
  const household = await householdOf(ctx);
  const arg = ctx.match.trim();
  if (!arg) {
    const tz = householdTz(household);
    const now = new Intl.DateTimeFormat('ru-RU', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());
    await ctx.reply(
      `Часовой пояс: <b>${esc(tz)}</b>, у вас сейчас ${now}. От него зависит, что считается «сегодня».\n\nСменить: <code>/timezone Europe/Moscow</code> или <code>/timezone +3</code>.`,
      { parse_mode: 'HTML' },
    );
    return;
  }
  const tz = parseTimezone(arg);
  if (!tz) {
    await ctx.reply('Не понял часовой пояс. Примеры: /timezone Europe/Berlin, /timezone +4');
    return;
  }
  await setHouseholdTimezone(household.id, tz);
  await ctx.reply(`Часовой пояс: ${tz} ✅`);
});
