import { InlineKeyboard, type Api } from 'grammy';
import { config } from '../config.js';
import type { Household } from '../db/schema.js';
import { currencySymbol, currencyTimezone, QUICK_CURRENCIES } from '../domain/currency.js';
import { esc } from '../domain/formatting.js';
import { setHouseholdCurrency } from '../services/households.js';
import { listActiveMembers, listAllMembers, registerIfNew } from '../services/members.js';
import { householdTz, updatePinnedBalance } from '../services/render.js';
import { displayName } from './context.js';

export const EXAMPLES =
  '<code>56 продукты</code>, <code>такси 12</code>, <code>вчера 30 кафе</code>';

export function currencyLabel(code: string): string {
  const symbol = currencySymbol(code);
  return symbol === code ? code : `${symbol} ${code}`;
}

export function currencyKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  QUICK_CURRENCIES.forEach((code, i) => {
    kb.text(currencyLabel(code), `cur:${code}`);
    if (i % 4 === 3) kb.row();
  });
  return kb.row().text('Другая…', 'cur:other');
}

const GROUP_WELCOME = `Привет! Я Lari — считаю общие траты и делю их поровну между участниками группы.

Пишите траты обычными сообщениями: ${EXAMPLES}. Я сам пойму категорию, поделю поровну и покажу, кто кому должен.`;

const PERSONAL_WELCOME = `Привет! Я Lari — веду учёт трат.

Здесь, в личке, — твой личный учёт: пиши траты обычными сообщениями, например ${EXAMPLES}. Я сам пойму категорию, а статистику покажу по /stats.

Чтобы делить траты с друзьями, добавь меня в общую группу.`;

export async function sendWelcome(api: Api, household: Household): Promise<void> {
  const personal = household.kind === 'personal';
  const intro = personal ? PERSONAL_WELCOME : GROUP_WELCOME;
  if (!household.currency) {
    await api.sendMessage(household.tgChatId, `${intro}\n\nВ какой валюте считаем?`, {
      parse_mode: 'HTML',
      reply_markup: currencyKeyboard(),
    });
    return;
  }
  await api.sendMessage(
    household.tgChatId,
    `${intro}\n\nВалюта: ${currencyLabel(household.currency)} (сменить — /currency). Все команды — /help.`,
    { parse_mode: 'HTML' },
  );
  if (!personal) {
    await sendMembersPanel(api, household);
    await updatePinnedBalance(api, household);
  }
}

export async function completeOnboarding(
  api: Api,
  household: Household,
  currency: string,
): Promise<void> {
  const timezone = household.timezone ?? currencyTimezone(currency) ?? config().TZ;
  await setHouseholdCurrency(household.id, currency, timezone);
  Object.assign(household, { currency, timezone });
  const write = household.kind === 'personal' ? 'Пиши' : 'Пишите';
  await api.sendMessage(
    household.tgChatId,
    `Готово ✅ Считаем в ${currencyLabel(currency)}. ${write} траты — например ${EXAMPLES}.\n\nДаты считаю по поясу ${esc(householdTz(household))} (сменить — /timezone). Все команды — /help.`,
    { parse_mode: 'HTML' },
  );
  if (household.kind === 'group') {
    await sendMembersPanel(api, household);
    await updatePinnedBalance(api, household);
  }
}

/** People in the chat the bot has never seen; Telegram does not let bots list members. */
export async function unseenMembersCount(api: Api, household: Household): Promise<number> {
  try {
    const humans = (await api.getChatMemberCount(household.tgChatId)) - 1;
    const known = (await listAllMembers(household.id)).length;
    return Math.max(0, humans - known);
  } catch (err) {
    console.warn('telegram_member_count_failed', { householdId: household.id, error: String(err) });
    return 0;
  }
}

export async function renderMembersPanel(
  api: Api,
  household: Household,
): Promise<{ text: string; keyboard: InlineKeyboard }> {
  const [active, unseen] = await Promise.all([
    listActiveMembers(household.id),
    unseenMembersCount(api, household),
  ]);
  const list = active.length > 0 ? active.map((m) => esc(m.displayName)).join(', ') : 'пока никого';
  const lines = [
    `👥 <b>В дележе:</b> ${list}`,
    'Траты делятся поровну между ними.',
    ...(unseen > 0
      ? [
          '',
          `⏳ В группе есть ещё ${unseen} чел., которых я пока не вижу — Telegram не показывает ботам список участников. Нажмите «Я участвую» или просто напишите что-нибудь в чат.`,
        ]
      : []),
  ];
  return {
    text: lines.join('\n'),
    keyboard: new InlineKeyboard().text('✅ Я участвую', 'j').text('🚪 Я больше не участвую', 'lv'),
  };
}

export async function sendMembersPanel(api: Api, household: Household): Promise<void> {
  const { text, keyboard } = await renderMembersPanel(api, household);
  await api.sendMessage(household.tgChatId, text, { parse_mode: 'HTML', reply_markup: keyboard });
}

/** Admins are the only members a bot can list, so register them as soon as it joins. */
export async function registerVisibleMembers(
  api: Api,
  household: Household,
  adder?: { id: number; is_bot: boolean; first_name: string; username?: string },
): Promise<void> {
  const people = adder && !adder.is_bot ? [adder] : [];
  try {
    const admins = await api.getChatAdministrators(household.tgChatId);
    people.push(...admins.map((a) => a.user).filter((u) => !u.is_bot));
  } catch (err) {
    console.warn('telegram_admins_failed', { householdId: household.id, error: String(err) });
  }
  for (const user of people) await registerIfNew(household.id, user.id, displayName(user));
}
