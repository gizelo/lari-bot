import { formatMinor } from './money.js';

type CurrencyInfo = { symbol: string; timezone: string; clock: string };

const SUPPORTED: Record<string, CurrencyInfo> = {
  GEL: { symbol: '₾', timezone: 'Asia/Tbilisi', clock: 'тбилисскому' },
  EUR: { symbol: '€', timezone: 'Europe/Berlin', clock: 'берлинскому' },
};

export const SUPPORTED_CURRENCIES = Object.keys(SUPPORTED);

const ALIASES: Record<string, string> = {
  '₾': 'GEL',
  лари: 'GEL',
  '€': 'EUR',
  евро: 'EUR',
};

/** Accepts a supported ISO 4217 code, its symbol, or its Russian name. */
export function parseCurrency(input: string): string | null {
  const raw = input.trim().toLowerCase();
  const code = ALIASES[raw] ?? raw.toUpperCase();
  return code in SUPPORTED ? code : null;
}

export function currencySymbol(code: string): string {
  return SUPPORTED[code]?.symbol ?? code;
}

function supported(code: string): CurrencyInfo {
  const info = SUPPORTED[code];
  if (!info) throw new Error(`Unsupported currency: ${code}`);
  return info;
}

/** The chat timezone follows its currency. */
export function currencyTimezone(code: string): string {
  return supported(code).timezone;
}

/** «по тбилисскому времени» */
export function currencyClock(code: string): string {
  return `по ${supported(code).clock} времени`;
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
