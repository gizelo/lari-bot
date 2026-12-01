import { isValidDate, shiftDays } from './dates.js';

/** Half-open date range [start, end); null bounds are open. */
export type Period = { start: string | null; end: string | null; label: string };

export const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];

// Three-letter stems match every case form: «июль», «июля», «июн».
const MONTH_STEMS = [
  'янв',
  'фев',
  'мар',
  'апр',
  'мая',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

export function monthTitle(ym: string): string {
  const [year, month] = ym.split('-');
  return `${MONTHS[Number(month) - 1]} ${year}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function monthPeriod(year: number, month: number): Period | null {
  if (month < 1 || month > 12) return null;
  const start = `${year}-${pad(month)}-01`;
  const end = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
  return { start, end, label: monthTitle(`${year}-${pad(month)}`) };
}

function monthIndex(word: string): number | null {
  const w = word.toLowerCase();
  if (w === 'май') return 5;
  const i = MONTH_STEMS.findIndex((stem) => w.startsWith(stem));
  return i === -1 ? null : i + 1;
}

const ruDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

type ParsedDate = { iso: string; hasYear: boolean };

function parseDate(token: string, currentYear: number): ParsedDate | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(token);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    return isValidDate(y, m, d) ? { iso: token, hasYear: true } : null;
  }
  const ru = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/.exec(token);
  if (!ru) return null;
  const [d, m] = [Number(ru[1]), Number(ru[2])];
  const y = ru[3] ? Number(ru[3]) : currentYear;
  if (!isValidDate(y, m, d)) return null;
  return { iso: `${y}-${pad(m)}-${pad(d)}`, hasYear: Boolean(ru[3]) };
}

function shiftYear(iso: string, years: number): string {
  return `${Number(iso.slice(0, 4)) + years}${iso.slice(4)}`;
}

/**
 * Parses a period argument of /stats and /export. Accepts nothing (all time), a year, a month
 * (07, 2026-07, 07.2026, «июль», «июль 2025»), a day, a range of two days, or a keyword.
 */
export function parsePeriod(arg: string, today: string): Period | null {
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  const text = arg.trim().toLowerCase().replaceAll('ё', 'е');

  if (['', 'все', 'всё', 'all', 'всё время', 'все время'].includes(text)) {
    return { start: null, end: null, label: 'за всё время' };
  }
  if (text === 'сегодня') return { start: today, end: shiftDays(today, 1), label: ruDate(today) };
  if (text === 'вчера') {
    const day = shiftDays(today, -1);
    return { start: day, end: today, label: ruDate(day) };
  }
  if (text === 'неделя') {
    return { start: shiftDays(today, -6), end: shiftDays(today, 1), label: 'последние 7 дней' };
  }
  if (text === 'месяц') return monthPeriod(currentYear, currentMonth);
  if (text === 'год') return parsePeriod(String(currentYear), today);

  if (/^\d{4}$/.test(text)) {
    const y = Number(text);
    return { start: `${y}-01-01`, end: `${y + 1}-01-01`, label: `${y} год` };
  }
  if (/^\d{1,2}$/.test(text)) return monthPeriod(currentYear, Number(text));
  const ym = /^(\d{4})-(\d{1,2})$/.exec(text) ?? /^(\d{1,2})\.(\d{4})$/.exec(text);
  if (ym) {
    const [y, m] = text.includes('-') ? [ym[1], ym[2]] : [ym[2], ym[1]];
    return monthPeriod(Number(y), Number(m));
  }
  const named = /^([а-я]+)(?:\s+(\d{4}))?$/.exec(text);
  if (named) {
    const month = monthIndex(named[1]!);
    return month ? monthPeriod(named[2] ? Number(named[2]) : currentYear, month) : null;
  }

  const tokens = text
    .replace(/\.\.|–|—/g, ' ')
    .replace(/^(\d[\d.]*)-(\d[\d.]*)$/, '$1 $2')
    .split(/\s+/)
    .filter((t) => !['с', 'по', 'до', '-'].includes(t));
  if (tokens.length === 1) {
    const day = parseDate(tokens[0]!, currentYear);
    return day ? { start: day.iso, end: shiftDays(day.iso, 1), label: ruDate(day.iso) } : null;
  }
  if (tokens.length !== 2) return null;
  const from = parseDate(tokens[0]!, currentYear);
  const to = parseDate(tokens[1]!, currentYear);
  if (!from || !to) return null;
  // «01.12 15.01» crosses New Year: the start belongs to the previous year.
  const start = from.iso > to.iso && !from.hasYear ? shiftYear(from.iso, -1) : from.iso;
  if (start > to.iso) return null;
  return { start, end: shiftDays(to.iso, 1), label: `${ruDate(start)} – ${ruDate(to.iso)}` };
}
