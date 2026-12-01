import type { Api } from 'grammy';
import { InlineKeyboard } from 'grammy';
import { config } from '../config.js';
import type { Household } from '../db/schema.js';
import { shiftDays, todayIn } from '../domain/dates.js';
import { transfersByCurrency, type CurrencyTransfer } from '../domain/balance.js';
import {
  renderExpenseReply,
  renderPinned,
  type ExpenseView,
  type MemberNames,
} from '../domain/formatting.js';
import { listActiveCategories } from './categories.js';
import { setPinnedMessage } from './households.js';
import { listAllMembers, memberNames } from './members.js';
import { loadBalanceEntries, type ExpenseRow } from './expenses.js';

export type BalanceView = { transfers: CurrencyTransfer[]; names: MemberNames };

export async function balanceView(householdId: string): Promise<BalanceView> {
  const [entries, all] = await Promise.all([
    loadBalanceEntries(householdId),
    listAllMembers(householdId),
  ]);
  return { transfers: transfersByCurrency(entries), names: memberNames(all) };
}

export function householdTz(household: Household): string {
  return household.timezone ?? config().TZ;
}

export function toExpenseView(row: ExpenseRow): ExpenseView {
  return {
    amountMinor: row.amountMinor,
    currency: row.currency,
    kind: row.kind,
    comment: row.comment,
    spentOn: row.spentOn,
    deleted: row.deletedAt !== null,
    payerId: row.payerId,
    categoryName: row.categoryName,
    categoryEmoji: row.categoryEmoji,
  };
}

export async function categoryPickerKeyboard(
  householdId: string,
  expenseIdForBack?: string,
): Promise<InlineKeyboard> {
  const cats = await listActiveCategories(householdId);
  const kb = new InlineKeyboard();
  cats.forEach((c, i) => {
    kb.text(`${c.emoji ? `${c.emoji} ` : ''}${c.name}`, `cs:${c.id}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row();
  if (expenseIdForBack) kb.text('⬅️ Назад', `cb:${expenseIdForBack}`);
  return kb;
}

/** Shows the last eight days and encodes the selected date as ISO in the callback. */
export function datePickerKeyboard(timeZone: string, expenseIdForBack: string): InlineKeyboard {
  const today = todayIn(timeZone);
  const kb = new InlineKeyboard();
  for (let i = 0; i < 8; i++) {
    const iso = shiftDays(today, -i);
    const label =
      i === 0 ? 'Сегодня' : i === 1 ? 'Вчера' : `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
    kb.text(label, `dd:${iso}`);
    if (i % 2 === 1) kb.row();
  }
  return kb.text('⬅️ Назад', `cb:${expenseIdForBack}`);
}

export async function expenseKeyboard(row: ExpenseRow): Promise<InlineKeyboard> {
  if (row.deletedAt !== null) return new InlineKeyboard().text('↩️ Вернуть', `r:${row.id}`);
  if (row.kind === 'settlement') return new InlineKeyboard().text('🗑 Удалить', `d:${row.id}`);
  if (!row.categoryId) {
    const kb = await categoryPickerKeyboard(row.householdId);
    return kb.text('📅 Дата', `dp:${row.id}`).text('🗑 Удалить', `d:${row.id}`);
  }
  return new InlineKeyboard()
    .text('🏷 Категория', `c:${row.id}`)
    .text('📅 Дата', `dp:${row.id}`)
    .text('🗑 Удалить', `d:${row.id}`);
}

export async function renderExpenseMessage(
  household: Household,
  row: ExpenseRow,
): Promise<{ text: string; keyboard: InlineKeyboard }> {
  const { transfers, names } = await balanceView(row.householdId);
  const text = renderExpenseReply(
    toExpenseView(row),
    names,
    household.kind === 'personal' ? null : transfers,
    todayIn(householdTz(household)),
  );
  return { text, keyboard: await expenseKeyboard(row) };
}

export async function refreshExpenseReply(
  api: Api,
  household: Household,
  row: ExpenseRow,
): Promise<void> {
  if (!row.tgReplyMessageId) return;
  const { text, keyboard } = await renderExpenseMessage(household, row);
  try {
    await api.editMessageText(household.tgChatId, row.tgReplyMessageId, text, {
      parse_mode: 'HTML',
      reply_markup: keyboard,
    });
  } catch (err) {
    if (!String(err).includes('message is not modified')) throw err;
  }
}

/** Maintains one pinned message with the current balance in group chats. */
export async function updatePinnedBalance(api: Api, household: Household): Promise<void> {
  if (household.kind === 'personal') return;
  const { transfers, names } = await balanceView(household.id);
  const text = renderPinned(transfers, names, householdTz(household));
  if (household.pinnedMessageId) {
    try {
      await api.editMessageText(household.tgChatId, household.pinnedMessageId, text, {
        parse_mode: 'HTML',
      });
      return;
    } catch (err) {
      const message = String(err);
      if (message.includes('message is not modified')) return;
      const missing =
        message.includes('message to edit not found') ||
        message.includes("message can't be edited");
      if (!missing) throw err;
    }
  }

  const sent = await api.sendMessage(household.tgChatId, text, { parse_mode: 'HTML' });
  await setPinnedMessage(household.id, sent.message_id);
  household.pinnedMessageId = sent.message_id;
  try {
    await api.pinChatMessage(household.tgChatId, sent.message_id, {
      disable_notification: true,
    });
  } catch (err) {
    console.warn('telegram_pin_failed', { householdId: household.id, error: String(err) });
  }
}
