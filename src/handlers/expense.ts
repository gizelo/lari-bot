import { Composer, InlineKeyboard, type Api, type Context } from 'grammy';
import type { Household } from '../db/schema.js';
import { todayIn } from '../domain/dates.js';
import { renderConfirmRequest } from '../domain/formatting.js';
import { parseExpense, type ParsedExpense } from '../domain/parser.js';
import { splitEqually } from '../domain/split.js';
import { listActiveCategories } from '../services/categories.js';
import { createExpense, getExpenseRow, setReplyMessageId } from '../services/expenses.js';
import { ensureMember, listActiveMembers } from '../services/members.js';
import {
  householdTz,
  renderExpenseMessage,
  toExpenseView,
  updatePinnedBalance,
} from '../services/render.js';
import { displayName, householdOf } from './context.js';
import { currencyKeyboard, unseenMembersCount } from './onboarding.js';

type SendMessageOptions = Parameters<Api['sendMessage']>[2];

export async function sendMessageWithReplyFallback(
  api: Api,
  chatId: number,
  text: string,
  replyToMessageId: number,
  options: SendMessageOptions = {},
) {
  try {
    return await api.sendMessage(chatId, text, {
      ...options,
      reply_parameters: { message_id: replyToMessageId },
    });
  } catch (error) {
    const description =
      typeof error === 'object' && error && 'description' in error
        ? String(error.description)
        : String(error);
    if (!description.includes('message to be replied not found')) throw error;
    return api.sendMessage(chatId, text, options);
  }
}

export async function parseChatMessage(
  household: Household,
  text: string,
): Promise<ParsedExpense | null> {
  const categories = await listActiveCategories(household.id);
  return parseExpense(
    text,
    categories.map((c) => ({ id: c.id, name: c.name, aliases: c.aliases })),
    todayIn(householdTz(household)),
  );
}

/** A personal ledger has one member who carries the whole amount. */
async function sharesFor(household: Household, payerId: string, amountMinor: number) {
  if (household.kind === 'personal') return [{ memberId: payerId, shareMinor: amountMinor }];
  const active = await listActiveMembers(household.id);
  return splitEqually(
    amountMinor,
    active.map((m) => m.id),
    payerId,
  );
}

/** Shared path for new messages and edits without an existing expense. */
export async function handleNewExpense(
  ctx: Context,
  messageId: number,
  text: string,
): Promise<void> {
  const chat = ctx.chat;
  const from = ctx.from;
  if (!chat || !from || from.is_bot) return;

  const household = await householdOf(ctx);
  const parsed = await parseChatMessage(household, text);
  if (!parsed) return; // Ignore messages that are not expenses.

  if (!household.currency) {
    await sendMessageWithReplyFallback(
      ctx.api,
      chat.id,
      'Сначала выберите валюту — потом просто повторите трату.',
      messageId,
      { reply_markup: currencyKeyboard() },
    );
    return;
  }

  const payer = await ensureMember(household.id, from.id, displayName(from));
  const shares = await sharesFor(household, payer.id, parsed.amountMinor);

  const result = await createExpense({
    householdId: household.id,
    kind: 'expense',
    categoryId: parsed.categoryId,
    payerId: payer.id,
    amountMinor: parsed.amountMinor,
    currency: household.currency,
    comment: parsed.comment,
    spentOn: parsed.spentOn,
    tgMessageId: messageId,
    sourceKey: `message:${chat.id}:${messageId}`,
    createdByTgId: from.id,
    pending: parsed.needsConfirmation,
    shares,
  });
  const created = result.expense;
  if (!result.created && created.tgReplyMessageId) {
    await updatePinnedBalance(ctx.api, household);
    return;
  }

  const row = (await getExpenseRow(household.id, created.id))!;
  if (created.deletedAt) {
    const reply = await sendMessageWithReplyFallback(
      ctx.api,
      chat.id,
      renderConfirmRequest(toExpenseView(row)),
      messageId,
      {
        reply_markup: new InlineKeyboard()
          .text('✅ Да, всё верно', `ok:${created.id}`)
          .text('✖️ Отмена', `x:${created.id}`),
      },
    );
    await setReplyMessageId(household.id, created.id, reply.message_id);
    return;
  }

  const { text: replyText, keyboard } = await renderExpenseMessage(household, row);
  const unseen = household.kind === 'group' ? await unseenMembersCount(ctx.api, household) : 0;
  const warning =
    unseen > 0
      ? `\n\n⏳ Поделил на ${shares.length}, но в группе есть ещё ${unseen} чел., которых я не вижу. Пусть нажмут «Я участвую» в /members или просто напишут что-нибудь.`
      : '';
  const reply = await sendMessageWithReplyFallback(
    ctx.api,
    chat.id,
    replyText + warning,
    messageId,
    { parse_mode: 'HTML', reply_markup: keyboard },
  );
  await setReplyMessageId(household.id, created.id, reply.message_id);
  await updatePinnedBalance(ctx.api, household);
}

export const expenseComposer = new Composer();

expenseComposer.on('message:text', async (ctx) => {
  const text = ctx.message.text;
  if (text.startsWith('/')) return;
  await handleNewExpense(ctx, ctx.message.message_id, text);
});
