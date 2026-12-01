import { Composer, InlineKeyboard, type Context } from 'grammy';
import type { Household, Member } from '../db/schema.js';
import { money } from '../domain/currency.js';
import { todayIn } from '../domain/dates.js';
import { esc, renderTransfers } from '../domain/formatting.js';
import { parseAmountToMinor } from '../domain/money.js';
import { createExpense, listRecentExpenses, setReplyMessageId } from '../services/expenses.js';
import { ensureMember, listActiveMembers, listAllMembers } from '../services/members.js';
import { balanceView, householdTz, updatePinnedBalance } from '../services/render.js';
import { displayName, householdOf, isPersonal, resolveHousehold } from './context.js';
import { registerVisibleMembers, sendMembersPanel, sendWelcome } from './onboarding.js';

export const commandsComposer = new Composer();
const cmd = commandsComposer;

const GROUP_ONLY =
  'Это твой личный учёт — здесь нет долгов и участников. Чтобы делить траты с друзьями, добавь меня в общую группу.';

/** Runs a group-only command, answering with an explanation in a personal ledger. */
function groupOnly(handler: (ctx: Context, hh: Household) => Promise<void>) {
  return async (ctx: Context) => {
    const hh = await householdOf(ctx);
    if (isPersonal(hh)) {
      await ctx.reply(GROUP_ONLY);
      return;
    }
    await handler(ctx, hh);
  };
}

export function isSettlementAmountAllowed(amountMinor: number, debtMinor: number): boolean {
  return amountMinor > 0 && amountMinor <= debtMinor;
}

cmd.command('start', async (ctx) => {
  const { household } = await resolveHousehold(ctx);
  if (!isPersonal(household)) await registerVisibleMembers(ctx.api, household, ctx.from);
  await sendWelcome(ctx.api, household);
});

const sendBalance = groupOnly(async (ctx, hh) => {
  const { transfers, names } = await balanceView(hh.id);
  await ctx.reply(`⚖️ ${renderTransfers(transfers, names)}`, { parse_mode: 'HTML' });
});
cmd.command('balance', sendBalance);
cmd.hears(/^баланс$/iu, sendBalance);

async function sendLast(ctx: Context): Promise<void> {
  const hh = await householdOf(ctx);
  const rows = await listRecentExpenses(hh.id, 10);
  if (rows.length === 0) {
    await ctx.reply('Записей пока нет.');
    return;
  }
  const kb = new InlineKeyboard();
  const lines = rows.map((r, i) => {
    const date = `${r.spentOn.slice(8, 10)}.${r.spentOn.slice(5, 7)}`;
    const amount = money(r.amountMinor, r.currency);
    const cat = r.kind === 'settlement' ? '💸 расчёт' : (r.categoryName ?? 'без категории');
    const payer = isPersonal(hh) ? '' : ` · ${esc(r.payerName)}`;
    const comment = r.comment ? ` · ${esc(r.comment)}` : '';
    kb.text(`🗑 ${i + 1}. ${date} · ${amount}`, `d:${r.id}`).row();
    return `${i + 1}. ${date} · <b>${amount}</b> · ${esc(cat)}${payer}${comment}`;
  });
  await ctx.reply(`🧾 Последние записи:\n${lines.join('\n')}`, {
    parse_mode: 'HTML',
    reply_markup: kb,
  });
}

cmd.command('last', sendLast);
cmd.hears(/^последние$/iu, sendLast);

/** Creates a pending settlement and asks for confirmation, like a large expense. */
async function proposeSettlement(
  ctx: Context,
  hh: Household,
  from: Member,
  to: Member,
  amountMinor: number,
  currency: string,
): Promise<void> {
  const result = await createExpense({
    householdId: hh.id,
    kind: 'settlement',
    categoryId: null,
    payerId: from.id,
    amountMinor,
    currency,
    comment: to.displayName,
    spentOn: todayIn(householdTz(hh)),
    createdByTgId: ctx.from?.id ?? 0,
    sourceKey: `settlement:${ctx.update.update_id}:${from.id}:${to.id}:${currency}`,
    pending: true,
    shares: [{ memberId: to.id, shareMinor: amountMinor }],
  });
  const created = result.expense;
  if (!result.created && created.tgReplyMessageId) return;
  const amount = money(amountMinor, currency);
  const msg = await ctx.reply(
    `Рассчитаться на ${amount}?\n${esc(from.displayName)} переводит ${esc(to.displayName)} ${amount}.`,
    {
      reply_markup: new InlineKeyboard()
        .text('✅ Подтвердить', `ok:${created.id}`)
        .text('✖️ Отмена', `x:${created.id}`),
    },
  );
  await setReplyMessageId(hh.id, created.id, msg.message_id);
}

async function settle(ctx: Context, hh: Household, arg?: string): Promise<void> {
  const { transfers } = await balanceView(hh.id);
  if (transfers.length === 0) {
    await ctx.reply('Вы в расчёте 🎉');
    return;
  }
  const all = await listAllMembers(hh.id);
  const byId = new Map(all.map((m) => [m.id, m]));

  if (arg) {
    const amountMinor = parseAmountToMinor(arg);
    if (!amountMinor) {
      await ctx.reply('Не понял сумму. Пример: /settle 20');
      return;
    }
    // A partial settlement is initiated by the debtor, in the chat's current currency.
    const caller = all.find((m) => m.tgUserId === ctx.from?.id);
    const mine = transfers.filter((t) => t.fromId === caller?.id && t.currency === hh.currency);
    if (!caller || mine.length === 0) {
      await ctx.reply('Ты сейчас никому не должен — частичный расчёт не нужен.');
      return;
    }
    const target = mine[0]!;
    if (!isSettlementAmountAllowed(amountMinor, target.amountMinor)) {
      await ctx.reply('Сумма больше текущего долга. Укажи сумму не больше долга.');
      return;
    }
    await proposeSettlement(ctx, hh, caller, byId.get(target.toId)!, amountMinor, target.currency);
    return;
  }

  for (const t of transfers) {
    await proposeSettlement(
      ctx,
      hh,
      byId.get(t.fromId)!,
      byId.get(t.toId)!,
      t.amountMinor,
      t.currency,
    );
  }
}

cmd.command(
  'settle',
  groupOnly((ctx, hh) => settle(ctx, hh, ctx.match?.toString().trim() || undefined)),
);
cmd.hears(
  /^рассчитались$/iu,
  groupOnly((ctx, hh) => settle(ctx, hh)),
);

const showMembers = groupOnly((ctx, hh) => sendMembersPanel(ctx.api, hh));
cmd.command('members', showMembers);
cmd.hears(/^участники$/iu, showMembers);

// Writing anything registers a member; /join also re-activates someone who opted out.
cmd.command(
  'join',
  groupOnly(async (ctx, hh) => {
    if (!ctx.from) return;
    await ensureMember(hh.id, ctx.from.id, displayName(ctx.from));
    const active = await listActiveMembers(hh.id);
    await ctx.reply(`Ты в дележе ✅ Участников: ${active.length}. Полный список: /members`);
    await updatePinnedBalance(ctx.api, hh);
  }),
);

const ENTRY_HELP = `<b>Внести трату</b> — просто сообщение:
<code>67 кафе</code> или <code>кафе 67</code>
<code>113 продукты карфур</code> — с комментарием
<code>вчера 20 такси</code>, <code>24.07 68 продукты</code> — с датой
<code>67</code> — без категории, я спрошу кнопками
Исправить — отредактируй своё сообщение, удалить — кнопкой под моим ответом.`;

const REPORTS_HELP = `/stats — статистика: /stats 07, /stats июль, /stats 2026, /stats 01.07 31.07, /stats неделя
/month — сводка за месяц с кнопками по категориям
/last — последние 10 записей
/export — выгрузка в CSV, тоже за период: /export 07
/categories — категории
/currency — валюта, /timezone — часовой пояс`;

const GROUP_HELP = `Я считаю общие траты группы и делю их поровну между участниками.

${ENTRY_HELP}

<b>Команды</b>
/balance — кто кому должен
/settle — рассчитаться, /settle 20 — частично
/members — кто в дележе
${REPORTS_HELP}

«Аня → Борис: 20» значит: Аня должна перевести Борису 20.`;

const PERSONAL_HELP = `Я веду твой личный учёт трат.

${ENTRY_HELP}

<b>Команды</b>
${REPORTS_HELP}

Чтобы делить траты с друзьями, добавь меня в общую группу.`;

async function sendHelp(ctx: Context): Promise<void> {
  const hh = await householdOf(ctx);
  await ctx.reply(isPersonal(hh) ? PERSONAL_HELP : GROUP_HELP, { parse_mode: 'HTML' });
}

cmd.command('help', sendHelp);
cmd.hears(/^помощь$/iu, sendHelp);
