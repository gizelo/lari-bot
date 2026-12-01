import { describe, expect, it } from 'vitest';
import { currencyTimezone, parseCurrency } from '../src/domain/currency.js';

describe('currency', () => {
  it('accepts only lari and euro by code, symbol or name', () => {
    expect(['GEL', 'gel', '₾', 'Лари'].map(parseCurrency)).toEqual(['GEL', 'GEL', 'GEL', 'GEL']);
    expect(['EUR', '€', 'евро'].map(parseCurrency)).toEqual(['EUR', 'EUR', 'EUR']);
    expect(['USD', '$', 'рубль'].map(parseCurrency)).toEqual([null, null, null]);
  });

  it('derives the timezone from the currency', () => {
    expect(currencyTimezone('GEL')).toBe('Asia/Tbilisi');
    expect(currencyTimezone('EUR')).toBe('Europe/Berlin');
  });
});
