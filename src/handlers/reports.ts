import { Composer, InlineKeyboard, InputFile, InputMediaBuilder, type Context } from 'grammy';
import type { Household, Member } from '../db/schema.js';
import { addTo, formatTotals, money, totalsWeight, type Totals } from '../domain/currency.js';
import { shiftDays, todayIn } from '../domain/dates.js';
import { esc, renderTransfers } from '../domain/formatting.js';
import { formatMinor } from '../domain/money.js';
import { monthTitle, parsePeriod, type Period } from '../domain/period.js';
import {
  listExpensesInRange,
  listMonthExpenses,
  withShares,
  type ExpenseRow,
  type ExpenseWithShares,
} from '../services/expenses.js';
import { listAllMembers } from '../services/members.js';
import { balanceView, householdTz } from '../services/render.js';
import { householdOf, isPersonal } from './context.js';

export const reportsComposer = new Composer();

type Bucket = {
  key: string;
  label: string;
  totals: Totals;
  count: number;
  byPayer: Map<string, Totals>;
};

function categoryBuckets(spends: ExpenseRow[], mainCurrency: string | null): Bucket[] {
  const buckets = new Map<string, Bucket>();
  for (const r of spends) {
    const key = r.categoryId ?? 'none';
    const label = r.categoryName
      ? `${r.categoryEmoji ? `${r.categoryEmoji} ` : ''}${r.categoryName}`
      : '❓ Без категории';
    const bucket = buckets.get(key) ?? {
      key,
      label,
      totals: new Map(),
      count: 0,
      byPayer: new Map(),
    };
    addTo(bucket.totals, r.currency, r.amountMinor);
    bucket.count++;
    const payer = bucket.byPayer.get(r.payerName) ?? new Map();
    addTo(payer, r.currency, r.amountMinor);
    bucket.byPayer.set(r.payerName, payer);
    buckets.set(key, bucket);
  }
  return [...buckets.values()].sort(
    (a, b) => totalsWeight(b.totals, mainCurrency) - totalsWeight(a.totals, mainCurrency),
  );
}

function sumTotals(rows: ExpenseRow[]): Totals {
  const totals: Totals = new Map();
  for (const r of rows) addTo(totals, r.currency, r.amountMinor);
  return totals;
}

function perPerson(entries: Map<string, Totals>, main: string | null): string {
  return [...entries.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'ru'))
    .map(([name, totals]) => `${esc(name)} ${formatTotals(totals, main)}`)
    .join(' · ');
}

function payerTotals(rows: ExpenseRow[]): Map<string, Totals> {
  const result = new Map<string, Totals>();
  for (const r of rows) {
    const totals = result.get(r.payerName) ?? new Map();
    addTo(totals, r.currency, r.amountMinor);
    result.set(r.payerName, totals);
  }
  return result;
}

function shareTotals(rows: ExpenseWithShares[], all: Member[]): Map<string, Totals> {
  const names = new Map(all.map((m) => [m.id, m.displayName]));
  const result = new Map<string, Totals>();
  for (const r of rows) {
    for (const s of r.shares) {
      const name = names.get(s.memberId) ?? '???';
      const totals = result.get(name) ?? new Map();
      addTo(totals, r.currency, s.shareMinor);
      result.set(name, totals);
    }
  }
  return result;
}

/** Share of the total, shown only when everything is in one currency. */
function percentOf(part: Totals, whole: Totals): string {
  if (whole.size !== 1 || part.size !== 1) return '';
  const [total] = [...whole.values()];
  const [value] = [...part.values()];
  if (!total) return '';
  const percent = Math.round((value! / total!) * 100);
  return ` · ${percent === 0 && value! > 0 ? '&lt;1' : percent}%`;
}

export function prevYm(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, '0')}`;
}

function nextYm(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return m === 12 ? `${y! + 1}-01` : `${y}-${String(m! + 1).padStart(2, '0')}`;
}

export function parseMonthArg(arg: string | undefined, tz: string): string | null {
  const today = todayIn(tz);
  if (!arg) return today.slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(arg)) {
    const month = Number(arg.slice(5));
    return month >= 1 && month <= 12 ? arg : null;
  }
  if (/^\d{1,2}$/.test(arg)) {
    const m = Number(arg);
    if (m < 1 || m > 12) return null;
    return `${today.slice(0, 4)}-${String(m).padStart(2, '0')}`;
  }
  return null;
}

const recordsWord = (n: number) => {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return 'запись';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'записи';
  return 'записей';
};

export async function monthSummaryView(
  hh: Household,
  ym: string,
): Promise<{ text: string; keyboard: InlineKeyboard }> {
  const personal = isPersonal(hh);
  const main = hh.currency;
  const [rows, { transfers, names }] = await Promise.all([
    listMonthExpenses(hh.id, ym),
    balanceView(hh.id),
  ]);
  const spends = rows.filter((r) => r.kind === 'expense');
  const title = `📊 <b>${monthTitle(ym)}</b>`;
  const balance = personal
    ? []
    : ['', '⚖️ Текущий баланс (за всё время):', renderTransfers(transfers, names)];

  const kb = new InlineKeyboard();
  let text: string;
  if (spends.length === 0) {
    text = [title, '', 'За этот месяц записей нет.', ...balance].join('\n');
  } else {
    const buckets = categoryBuckets(spends, main);
    const total = sumTotals(spends);
    const lines = buckets.map((b) =>
      personal
        ? `${esc(b.label)} — <b>${formatTotals(b.totals, main)}</b>${percentOf(b.totals, total)}`
        : `${esc(b.label)} — <b>${formatTotals(b.totals, main)}</b>\n      ${perPerson(b.byPayer, main)}`,
    );
    text = [
      title,
      '',
      ...lines,
      '─'.repeat(20),
      `ИТОГО <b>${formatTotals(total, main)}</b> (${spends.length} ${recordsWord(spends.length)})`,
      ...(personal ? [] : [`Заплатили: ${perPerson(payerTotals(spends), main)}`]),
      ...balance,
    ].join('\n');

    buckets.forEach((b, i) => {
      kb.text(b.label, `mc:${ym}:${b.key}`);
      if (i % 2 === 1) kb.row();
    });
    kb.row().text('📋 Все записи', `ml:${ym}`).row();
  }
  kb.text(`← ${monthTitle(prevYm(ym)).split(' ')[0]}`, `ms:${prevYm(ym)}`);
  if (ym < todayIn(householdTz(hh)).slice(0, 7)) {
    kb.text(`${monthTitle(nextYm(ym)).split(' ')[0]} →`, `ms:${nextYm(ym)}`);
  }
  return { text, keyboard: kb };
}

const MAX_LIST_LINES = 50;

async function monthListView(
  hh: Household,
  ym: string,
  categoryKey: string | null,
): Promise<{ text: string; keyboard: InlineKeyboard }> {
  const personal = isPersonal(hh);
  const main = hh.currency;
  const all = (await listMonthExpenses(hh.id, ym)).filter((r) => r.kind === 'expense');
  const rows =
    categoryKey === null ? all : all.filter((r) => (r.categoryId ?? 'none') === categoryKey);

  const header =
    categoryKey === null
      ? `📋 <b>${monthTitle(ym)}</b> — все записи`
      : `${esc(rows[0]?.categoryName ?? 'Без категории')} — <b>${monthTitle(ym)}</b>`;

  const lines = rows.slice(0, MAX_LIST_LINES).map((r) => {
    const date = `${r.spentOn.slice(8, 10)}.${r.spentOn.slice(5, 7)}`;
    const cat = categoryKey === null ? ` · ${r.categoryEmoji ?? r.categoryName ?? '❓'}` : '';
    const payer = personal ? '' : ` · ${esc(r.payerName)}`;
    const comment = r.comment ? ` · ${esc(r.comment)}` : '';
    return `${date} · <b>${money(r.amountMinor, r.currency)}</b>${cat}${payer}${comment}`;
  });
  if (rows.length > MAX_LIST_LINES) lines.push(`… и ещё ${rows.length - MAX_LIST_LINES}`);

  const byPayer = personal ? '' : ` · ${perPerson(payerTotals(rows), main)}`;
  const text = [
    header,
    `Всего <b>${formatTotals(sumTotals(rows), main)}</b> (${rows.length} ${recordsWord(rows.length)})${byPayer}`,
    '',
    ...(lines.length > 0 ? lines : ['Записей нет.']),
  ].join('\n');

  return { text, keyboard: new InlineKeyboard().text('⬅️ К сводке', `ms:${ym}`) };
}

const PERIOD_HINT =
  'Примеры: /stats, /stats 07, /stats июль, /stats 2026, /stats 01.07 31.07, /stats неделя';

function daysBetween(fromIso: string, toIsoInclusive: string): number {
  const ms = Date.parse(`${toIsoInclusive}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.floor(ms / 86_400_000) + 1;
}

export async function statsView(hh: Household, period: Period): Promise<string> {
  const personal = isPersonal(hh);
  const main = hh.currency;
  const rows = (await listExpensesInRange(hh.id, period.start, period.end)).filter(
    (r) => r.kind === 'expense',
  );
  const title = `📊 <b>Статистика</b> · ${esc(period.label)}`;
  if (rows.length === 0) return `${title}\n\nЗа этот период трат нет.`;

  const total = sumTotals(rows);
  const lines = categoryBuckets(rows, main).map(
    (b) => `${esc(b.label)} — <b>${formatTotals(b.totals, main)}</b>${percentOf(b.totals, total)}`,
  );
  const result = [
    title,
    '',
    ...lines,
    '─'.repeat(20),
    `ИТОГО <b>${formatTotals(total, main)}</b> (${rows.length} ${recordsWord(rows.length)})`,
  ];

  if (total.size === 1) {
    const today = todayIn(householdTz(hh));
    const last = period.end ? shiftDays(period.end, -1) : today;
    const to = last < today ? last : today;
    const days = daysBetween(period.start ?? rows[0]!.spentOn, to);
    const [currency, sum] = [...total.entries()][0]!;
    if (days > 1) result.push(`В среднем ${money(Math.round(sum / days), currency)} в день`);
  }
  if (!personal) {
    const all = await listAllMembers(hh.id);
    result.push(
      '',
      `Заплатили: ${perPerson(payerTotals(rows), main)}`,
      `Потратили (доли): ${perPerson(shareTotals(await withShares(hh.id, rows), all), main)}`,
    );
  }
  return result.join('\n');
}

function csv(rows: (string | number)[][]): Buffer {
  const cell = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  // The BOM makes Excel open UTF-8 Cyrillic correctly.
  return Buffer.from(`﻿${rows.map((r) => r.map(cell).join(',')).join('\n')}\n`, 'utf-8');
}

export function exportFiles(
  hh: Household,
  rows: ExpenseWithShares[],
  all: Member[],
): { records: Buffer; summary: Buffer } {
  const personal = isPersonal(hh);
  const names = new Map(all.map((m) => [m.id, m.displayName]));
  const amount = (minor: number) => formatMinor(minor);

  const records = personal
    ? [
        ['Дата', 'Сумма', 'Валюта', 'Категория', 'Комментарий'],
        ...rows.map((r) => [
          r.spentOn,
          amount(r.amountMinor),
          r.currency,
          r.categoryName ?? '',
          r.comment ?? '',
        ]),
      ]
    : [
        [
          'Дата',
          'Тип',
          'Сумма',
          'Валюта',
          'Категория',
          'Кто платил',
          'Кому (расчёт)',
          'Комментарий',
          ...all.map((m) => `Доля: ${m.displayName}`),
        ],
        ...rows.map((r) => {
          const settlement = r.kind === 'settlement';
          const shares = new Map(r.shares.map((s) => [s.memberId, s.shareMinor]));
          return [
            r.spentOn,
            settlement ? 'расчёт' : 'расход',
            amount(r.amountMinor),
            r.currency,
            r.categoryName ?? '',
            r.payerName,
            settlement ? (names.get(r.shares[0]?.memberId ?? '') ?? '') : '',
            settlement ? '' : (r.comment ?? ''),
            ...all.map((m) => (settlement ? '' : amount(shares.get(m.id) ?? 0))),
          ];
        }),
      ];

  const spends = rows.filter((r) => r.kind === 'expense');
  const summary: (string | number)[][] = [['Месяц', 'Категория', 'Валюта', 'Сумма', 'Записей']];
  const months = [...new Set(spends.map((r) => r.spentOn.slice(0, 7)))];
  for (const ym of months) {
    const inMonth = spends.filter((r) => r.spentOn.startsWith(ym));
    const byCategory = new Map<string, { totals: Totals; count: number }>();
    for (const r of inMonth) {
      const key = r.categoryName ?? 'Без категории';
      const entry = byCategory.get(key) ?? { totals: new Map(), count: 0 };
      addTo(entry.totals, r.currency, r.amountMinor);
      entry.count++;
      byCategory.set(key, entry);
    }
    for (const [category, { totals, count }] of byCategory) {
      for (const [currency, sum] of totals)
        summary.push([ym, category, currency, amount(sum), count]);
    }
    for (const [currency, sum] of sumTotals(inMonth)) {
      summary.push([ym, 'ИТОГО', currency, amount(sum), inMonth.length]);
    }
  }
  if (!personal) {
    const paid = new Map<string, Totals>();
    for (const r of spends) {
      const t = paid.get(r.payerId) ?? new Map();
      addTo(t, r.currency, r.amountMinor);
      paid.set(r.payerId, t);
    }
    const share = new Map<string, Totals>();
    for (const r of spends) {
      for (const s of r.shares) {
        const t = share.get(s.memberId) ?? new Map();
        addTo(t, r.currency, s.shareMinor);
        share.set(s.memberId, t);
      }
    }
    summary.push([], ['Участник', 'Валюта', 'Заплатил', 'Потратил (доля)']);
    for (const m of all) {
      const currencies = new Set([
        ...(paid.get(m.id)?.keys() ?? []),
        ...(share.get(m.id)?.keys() ?? []),
      ]);
      for (const c of currencies) {
        summary.push([
          m.displayName,
          c,
          amount(paid.get(m.id)?.get(c) ?? 0),
          amount(share.get(m.id)?.get(c) ?? 0),
        ]);
      }
    }
  }
  return { records: csv(records), summary: csv(summary) };
}

async function sendMonth(ctx: Context, arg?: string): Promise<void> {
  const hh = await householdOf(ctx);
  const ym = parseMonthArg(arg, householdTz(hh));
  if (!ym) {
    await ctx.reply('Не понял месяц. Форматы: /month, /month 07, /month 2026-07');
    return;
  }
  const { text, keyboard } = await monthSummaryView(hh, ym);
  await ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
}

reportsComposer.command('month', async (ctx) => sendMonth(ctx, ctx.match.trim() || undefined));
reportsComposer.hears(/^(итого|месяц)$/iu, async (ctx) => sendMonth(ctx));

reportsComposer.callbackQuery(/^ms:(\d{4}-\d{2})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const { text, keyboard } = await monthSummaryView(await householdOf(ctx), ctx.match[1]!);
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard }).catch(() => {});
});

reportsComposer.callbackQuery(/^ml:(\d{4}-\d{2})$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const { text, keyboard } = await monthListView(await householdOf(ctx), ctx.match[1]!, null);
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard }).catch(() => {});
});

reportsComposer.callbackQuery(/^mc:(\d{4}-\d{2}):(.+)$/, async (ctx) => {
  await ctx.answerCallbackQuery();
  const hh = await householdOf(ctx);
  const { text, keyboard } = await monthListView(hh, ctx.match[1]!, ctx.match[2]!);
  await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard }).catch(() => {});
});

async function sendStats(ctx: Context, arg: string): Promise<void> {
  const hh = await householdOf(ctx);
  const period = parsePeriod(arg, todayIn(householdTz(hh)));
  if (!period) {
    await ctx.reply(`Не понял период. ${PERIOD_HINT}`);
    return;
  }
  await ctx.reply(await statsView(hh, period), { parse_mode: 'HTML' });
}

reportsComposer.command('stats', async (ctx) => sendStats(ctx, ctx.match));
reportsComposer.hears(/^статистика$/iu, async (ctx) => sendStats(ctx, ''));

reportsComposer.command('export', async (ctx) => {
  const hh = await householdOf(ctx);
  const period = parsePeriod(ctx.match, todayIn(householdTz(hh)));
  if (!period) {
    await ctx.reply(`Не понял период. ${PERIOD_HINT.replaceAll('/stats', '/export')}`);
    return;
  }
  const rows = await withShares(hh.id, await listExpensesInRange(hh.id, period.start, period.end));
  if (rows.length === 0) {
    await ctx.reply('За этот период записей нет — выгружать нечего.');
    return;
  }
  const all = await listAllMembers(hh.id);
  const { records, summary } = exportFiles(hh, rows, all);
  const suffix =
    period.start && period.end ? `${period.start}_${shiftDays(period.end, -1)}` : 'all-time';
  const caption = [
    `📦 Выгрузка · ${esc(period.label)} · ${rows.length} ${recordsWord(rows.length)}`,
  ];
  if (!isPersonal(hh)) {
    const { transfers, names } = await balanceView(hh.id);
    caption.push('', '⚖️ Баланс сейчас:', renderTransfers(transfers, names));
  }
  await ctx.replyWithMediaGroup([
    InputMediaBuilder.document(new InputFile(records, `lari-records-${suffix}.csv`)),
    InputMediaBuilder.document(new InputFile(summary, `lari-summary-${suffix}.csv`), {
      caption: caption.join('\n'),
      parse_mode: 'HTML',
    }),
  ]);
});
