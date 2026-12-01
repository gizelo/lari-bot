import type { CurrencyTransfer } from './balance.js';
import { money } from './currency.js';

// All bot messages use HTML parse mode, so user-controlled text must pass through esc().
export function esc(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export type MemberNames = Map<string, string>;

const name = (names: MemberNames, id: string) => esc(names.get(id) ?? '???');

export function renderTransfers(transfers: CurrencyTransfer[], names: MemberNames): string {
  if (transfers.length === 0) return 'Вы в расчёте 🎉';
  return transfers
    .map(
      (t) =>
        `${name(names, t.fromId)} → ${name(names, t.toId)}: ${money(t.amountMinor, t.currency)}`,
    )
    .join('\n');
}

export type ExpenseView = {
  amountMinor: number;
  currency: string;
  kind: 'expense' | 'settlement';
  comment: string | null;
  spentOn: string;
  deleted: boolean;
  payerId: string;
  categoryName: string | null;
  categoryEmoji: string | null;
};

function categoryLabel(view: ExpenseView): string | null {
  if (!view.categoryName) return null;
  return view.categoryEmoji
    ? `${view.categoryEmoji} ${esc(view.categoryName)}`
    : esc(view.categoryName);
}

/** `transfers` is null for a personal ledger, which has no balance and no payer to show. */
export function renderExpenseReply(
  view: ExpenseView,
  names: MemberNames,
  transfers: CurrencyTransfer[] | null,
  today: string,
): string {
  const payer = name(names, view.payerId);
  const amount = money(view.amountMinor, view.currency);
  const balance = transfers ? ['', `⚖️ ${renderTransfers(transfers, names)}`] : [];

  if (view.kind === 'settlement') {
    const to = view.comment ? ` → ${esc(view.comment)}` : '';
    const head = view.deleted
      ? `<s>💸 Расчёт ${amount}</s> отменён`
      : `💸 Рассчитались: ${payer}${to} ${amount}`;
    return [head, ...balance].join('\n');
  }

  const cat = categoryLabel(view);
  const dateLabel =
    view.spentOn !== today ? `за ${view.spentOn.slice(8, 10)}.${view.spentOn.slice(5, 7)}` : null;
  if (view.deleted) {
    return `<s>${amount}${cat ? ` · ${cat}` : ''}</s> удалено`;
  }
  const headParts = [
    amount,
    ...(cat ? [cat] : []),
    ...(transfers ? [payer] : []),
    ...(dateLabel ? [dateLabel] : []),
  ];
  const lines = [`✅ ${headParts.join(' · ')}`];
  if (view.comment) lines.push(esc(view.comment));
  if (!view.categoryName) lines.push('Категория?');
  lines.push(...balance);
  return lines.join('\n');
}

export function renderConfirmRequest(view: ExpenseView): string {
  return `Сумма ${money(view.amountMinor, view.currency)} — это правда? Подтверди или отмени.`;
}

export function renderPinned(
  transfers: CurrencyTransfer[],
  names: MemberNames,
  timeZone: string,
): string {
  const now = new Intl.DateTimeFormat('ru-RU', {
    timeZone,
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());
  return `⚖️ <b>Баланс</b>\n${renderTransfers(transfers, names)}\n\n<i>Обновлено ${now}</i>`;
}
