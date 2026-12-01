import { Composer, InlineKeyboard } from 'grammy';
import { renderConfirmRequest } from '../domain/formatting.js';
import { splitEqually } from '../domain/split.js';
import {
  findByMessageId,
  getExpenseRow,
  getShares,
  softDeleteExpense,
  updateParsedExpense,
} from '../services/expenses.js';
import { householdOf } from './context.js';
import { handleNewExpense, parseChatMessage } from './expense.js';
import { refreshExpenseReply, toExpenseView, updatePinnedBalance } from '../services/render.js';

export const editComposer = new Composer();

editComposer.on('edited_message:text', async (ctx) => {
  const text = ctx.editedMessage.text;
  if (text.startsWith('/')) return;

  const household = await householdOf(ctx);
  const existing = await findByMessageId(household.id, ctx.editedMessage.message_id);

  if (!existing) {
    // The edited message became an expense, so create it as a new record.
    await handleNewExpense(ctx, ctx.editedMessage.message_id, text);
    return;
  }
  if (existing.kind !== 'expense') return;

  const parsed = await parseChatMessage(household, text);

  if (!parsed) {
    await softDeleteExpense(household.id, existing.id);
    if (existing.tgReplyMessageId) {
      await ctx.api
        .editMessageText(
          ctx.chat.id,
          existing.tgReplyMessageId,
          'Сообщение изменено и больше не похоже на расход — запись удалена.',
          { reply_markup: new InlineKeyboard().text('↩️ Вернуть', `r:${existing.id}`) },
        )
        .catch(() => {});
    }
    await updatePinnedBalance(ctx.api, household);
    return;
  }

  // Preserve the original membership snapshot; edits only change the amount and attributes.
  const participantIds = (await getShares(household.id, existing.id)).map((s) => s.memberId);
  await updateParsedExpense(household.id, existing.id, {
    amountMinor: parsed.amountMinor,
    categoryId: parsed.categoryId,
    comment: parsed.comment,
    spentOn: parsed.spentOn,
    shares: splitEqually(parsed.amountMinor, participantIds, existing.payerId),
  });

  if (parsed.needsConfirmation) {
    await softDeleteExpense(household.id, existing.id);
    if (existing.tgReplyMessageId) {
      const row = (await getExpenseRow(household.id, existing.id))!;
      await ctx.api
        .editMessageText(
          ctx.chat.id,
          existing.tgReplyMessageId,
          renderConfirmRequest(toExpenseView(row)),
          {
            reply_markup: new InlineKeyboard()
              .text('✅ Да, всё верно', `ok:${existing.id}`)
              .text('✖️ Отмена', `x:${existing.id}`),
          },
        )
        .catch(() => {});
    }
    await updatePinnedBalance(ctx.api, household);
    return;
  }

  const row = (await getExpenseRow(household.id, existing.id))!;
  await refreshExpenseReply(ctx.api, household, row);
  await updatePinnedBalance(ctx.api, household);
});
