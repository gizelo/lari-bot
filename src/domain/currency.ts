import { formatMinor } from './money.js';

type CurrencyInfo = { symbol: string; timezone?: string };

const KNOWN: Record<string, CurrencyInfo> = {
  GEL: { symbol: '₾', timezone: 'Asia/Tbilisi' },
  USD: { symbol: '$' },
  EUR: { symbol: '€' },
  RUB: { symbol: '₽', timezone: 'Europe/Moscow' },
  KZT: { symbol: '₸', timezone: 'Asia/Almaty' },
  UAH: { symbol: '₴', timezone: 'Europe/Kyiv' },
  BYN: { symbol: 'Br', timezone: 'Europe/Minsk' },
  AMD: { symbol: '֏', timezone: 'Asia/Yerevan' },
  TRY: { symbol: '₺', timezone: 'Europe/Istanbul' },
  GBP: { symbol: '£', timezone: 'Europe/London' },
  RSD: { symbol: 'дин', timezone: 'Europe/Belgrade' },
  THB: { symbol: '฿', timezone: 'Asia/Bangkok' },
};

/** Currencies offered as buttons during onboarding and in /currency. */
export const QUICK_CURRENCIES = ['GEL', 'USD', 'EUR', 'RUB', 'KZT', 'UAH', 'AMD', 'TRY'];

const ALIASES: Record<string, string> = {
  '₾': 'GEL',
  лари: 'GEL',
  $: 'USD',
  доллар: 'USD',
  доллары: 'USD',
  '€': 'EUR',
  евро: 'EUR',
  '₽': 'RUB',
  рубль: 'RUB',
  рубли: 'RUB',
  '₸': 'KZT',
  тенге: 'KZT',
  '₴': 'UAH',
  гривна: 'UAH',
  гривны: 'UAH',
  '֏': 'AMD',
  драм: 'AMD',
  '₺': 'TRY',
  лира: 'TRY',
  '£': 'GBP',
  фунт: 'GBP',
  '฿': 'THB',
  бат: 'THB',
};

/** Accepts an ISO 4217 code, a symbol, or a Russian name; returns the code or null. */
export function parseCurrency(input: string): string | null {
  const raw = input.trim();
  const alias = ALIASES[raw.toLowerCase()];
  if (alias) return alias;
  return /^[a-z]{3}$/i.test(raw) ? raw.toUpperCase() : null;
}

export function currencySymbol(code: string): string {
  return KNOWN[code]?.symbol ?? code;
}

export function currencyTimezone(code: string): string | undefined {
  return KNOWN[code]?.timezone;
}

export function money(minor: number, currency: string): string {
  return `${formatMinor(minor)} ${currencySymbol(currency)}`;
}

/** Amounts in different currencies cannot be summed, so totals are kept per currency. */
export type Totals = Map<string, number>;

export function addTo(totals: Totals, currency: string, minor: number): void {
  totals.set(currency, (totals.get(currency) ?? 0) + minor);
}

/** Lists the household's main currency first so single-currency output reads naturally. */
export function formatTotals(totals: Totals, mainCurrency?: string | null): string {
  const entries = [...totals.entries()].filter(([, v]) => v !== 0);
  if (entries.length === 0) return money(0, mainCurrency ?? 'GEL');
  entries.sort(([a], [b]) => (a === mainCurrency ? -1 : b === mainCurrency ? 1 : a < b ? -1 : 1));
  return entries.map(([c, v]) => money(v, c)).join(' + ');
}

/** Sort key for totals: the main currency amount dominates. */
export function totalsWeight(totals: Totals, mainCurrency?: string | null): number {
  return mainCurrency && totals.has(mainCurrency)
    ? totals.get(mainCurrency)!
    : Math.max(0, ...totals.values());
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Accepts an IANA name (Europe/Moscow) or a UTC offset (+3, UTC+4, -5). */
export function parseTimezone(input: string): string | null {
  const raw = input.trim();
  const offset = /^(?:utc|gmt)?\s*([+-])(\d{1,2})$/i.exec(raw);
  if (offset) {
    const hours = Number(offset[2]);
    if (hours > 14) return null;
    if (hours === 0) return 'Etc/UTC';
    // IANA Etc zones use inverted signs: UTC+3 is Etc/GMT-3.
    return `Etc/GMT${offset[1] === '+' ? '-' : '+'}${hours}`;
  }
  if (/^(?:utc|gmt)$/i.test(raw)) return 'Etc/UTC';
  if (!raw.includes('/')) return null;
  const match = Intl.supportedValuesOf('timeZone').find(
    (tz) => tz.toLowerCase() === raw.toLowerCase(),
  );
  if (match) return match;
  return isValidTimezone(raw) ? raw : null;
}
