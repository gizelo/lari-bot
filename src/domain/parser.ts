import { isValidDate, shiftDays } from './dates.js';
import { parseAmountToMinor } from './money.js';

export type ParserCategory = {
  id: string;
  name: string;
  aliases: string[];
};

export type ParsedExpense = {
  amountMinor: number;
  spentOn: string;
  categoryId: string | null;
  /** The token matched multiple categories; save without one and show category buttons. */
  ambiguousCategory: boolean;
  comment: string | null;
  /** Amounts above 100,000 require confirmation before affecting the balance. */
  needsConfirmation: boolean;
};

const CONFIRM_THRESHOLD_MINOR = 100_000 * 100;

const DATE_KEYWORDS: Record<string, number> = {
  сегодня: 0,
  вчера: -1,
  позавчера: -2,
};

const DATE_RE = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?$/;

function normalize(s: string): string {
  return s.toLowerCase().replaceAll('ё', 'е');
}

function stripPunct(s: string): string {
  return s.replace(/^[.,!?:;()"']+|[,!?:;()"']+$/g, '');
}

/**
 * Дата принимается только первым токеном. `дд.мм` без года считается датой лишь
 * когда дальше есть сумма — иначе `24.07 продукты` это расход на 24.07 ₾.
 */
function parseLeadingDate(token: string, restHasAmount: boolean, today: string): string | null {
  const keywordShift = DATE_KEYWORDS[normalize(token)];
  if (keywordShift !== undefined) return shiftDays(today, keywordShift);

  const m = DATE_RE.exec(token);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = m[3] ? Number(m[3]) : Number(today.slice(0, 4));
  if (!isValidDate(year, month, day)) return null;
  if (!m[3] && !restHasAmount) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

type CategoryMatch = { categoryId: string | null; ambiguous: boolean; tokenIndex: number };

function commonPrefixLength(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * How strongly a token matches a variant, or 0. Covers abbreviations («прод»), extensions of
 * roots of four or more letters («кофейня»), and Russian inflections that differ only in the
 * last two letters («аптеку», «продуктов»).
 */
function fuzzyScore(token: string, variant: string): number {
  if (token.length < 3) return 0;
  if (variant.startsWith(token)) return token.length;
  if (variant.length >= 4 && token.startsWith(variant)) return variant.length;
  const common = commonPrefixLength(token, variant);
  return common >= 4 && common >= Math.max(token.length, variant.length) - 2 ? common : 0;
}

function matchCategory(tokens: string[], categories: ParserCategory[]): CategoryMatch | null {
  const catVariants = categories.map((c) => ({
    id: c.id,
    variants: [normalize(c.name), ...c.aliases.map(normalize)],
  }));

  for (let i = 0; i < tokens.length; i++) {
    const token = normalize(stripPunct(tokens[i]!));
    if (!token) continue;

    const exact = catVariants.filter((c) => c.variants.includes(token));
    if (exact.length === 1) return { categoryId: exact[0]!.id, ambiguous: false, tokenIndex: i };
    if (exact.length > 1) return { categoryId: null, ambiguous: true, tokenIndex: i };

    let best = 0;
    let bestIds: string[] = [];
    for (const c of catVariants) {
      const score = Math.max(0, ...c.variants.map((v) => fuzzyScore(token, v)));
      if (score === 0 || score < best) continue;
      if (score > best) {
        best = score;
        bestIds = [c.id];
      } else {
        bestIds.push(c.id);
      }
    }
    if (bestIds.length === 1) return { categoryId: bestIds[0]!, ambiguous: false, tokenIndex: i };
    if (bestIds.length > 1) return { categoryId: null, ambiguous: true, tokenIndex: i };
  }
  return null;
}

/**
 * Чистая функция: текст сообщения -> расход или null.
 * null означает «это не расход» — бот обязан промолчать.
 */
export function parseExpense(
  text: string,
  categories: ParserCategory[],
  today: string,
): ParsedExpense | null {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  const isAmount = (t: string) => parseAmountToMinor(stripPunct(t)) !== null;

  let spentOn = today;
  let rest = tokens;
  const first = tokens[0]!;
  const date = parseLeadingDate(stripPunct(first), tokens.slice(1).some(isAmount), today);
  if (date) {
    spentOn = date;
    rest = tokens.slice(1);
  }

  const amountIndex = rest.findIndex(isAmount);
  if (amountIndex === -1) return null;
  const amountMinor = parseAmountToMinor(stripPunct(rest[amountIndex]!))!;
  if (amountMinor === 0) return null;

  const remaining = rest.filter((_, i) => i !== amountIndex);
  const match = matchCategory(remaining, categories);

  // Preserve an ambiguous token as a comment because it remains useful context.
  const commentTokens =
    match && !match.ambiguous ? remaining.filter((_, i) => i !== match.tokenIndex) : remaining;
  const comment = commentTokens.join(' ') || null;

  return {
    amountMinor,
    spentOn,
    categoryId: match?.categoryId ?? null,
    ambiguousCategory: match?.ambiguous ?? false,
    comment,
    needsConfirmation: amountMinor > CONFIRM_THRESHOLD_MINOR,
  };
}
