import { Composer, type Context } from 'grammy';
import type { Household } from '../db/schema.js';
import { currencyClock, currencyTimezone, parseCurrency } from '../domain/currency.js';
import { setHouseholdCurrency } from '../services/households.js';
import { balanceView } from '../services/render.js';
import { householdOf } from './context.js';
import { completeOnboarding, currencyKeyboard, currencyLabel } from './onboarding.js';

export const setupComposer = new Composer();

const UNSUPPORTED = 'Пока считаю только в лари и евро. Выбери:';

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
  await setHouseholdCurrency(household.id, code, currencyTimezone(code));
  await ctx.reply(
    `Валюта: ${currencyLabel(code)} ✅ Новые записи — в ней, старые остаются в своей валюте. Даты теперь ${currencyClock(code)}.`,
  );
}

setupComposer.command('currency', async (ctx) => {
  const household = await householdOf(ctx);
  const arg = ctx.match.trim();
  const code = arg ? parseCurrency(arg) : null;
  if (code) {
    await applyCurrency(ctx, household, code);
    return;
  }
  const prompt = arg
    ? UNSUPPORTED
    : household.currency
      ? `Сейчас считаем в ${currencyLabel(household.currency)}. Выбери новую валюту:`
      : 'В какой валюте считаем?';
  await ctx.reply(prompt, { reply_markup: currencyKeyboard() });
});

// Keyboards sent before the currency list shrank may still offer other codes.
setupComposer.callbackQuery(/^cur:(\w+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup().catch(() => {});
  const code = parseCurrency(ctx.match[1]!);
  if (!code) {
    await ctx.reply(UNSUPPORTED, { reply_markup: currencyKeyboard() });
    return;
  }
  await applyCurrency(ctx, await householdOf(ctx), code);
});
