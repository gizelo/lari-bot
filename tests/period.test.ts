import { describe, expect, it } from 'vitest';
import { parsePeriod } from '../src/domain/period.js';

const today = '2026-12-01';
const parse = (arg: string) => parsePeriod(arg, today);

describe('parsePeriod', () => {
  it('treats an empty argument as all time', () => {
    expect(parse('')).toEqual({ start: null, end: null, label: 'за всё время' });
  });

  it('parses months in numeric and named forms', () => {
    const july = { start: '2026-07-01', end: '2026-08-01', label: 'Июль 2026' };
    expect(parse('07')).toEqual(july);
    expect(parse('2026-07')).toEqual(july);
    expect(parse('07.2026')).toEqual(july);
    expect(parse('июль')).toEqual(july);
    expect(parse('июля 2026')).toEqual(july);
    expect(parse('декабрь 2025')).toMatchObject({ start: '2025-12-01', end: '2026-01-01' });
  });

  it('parses a year', () => {
    expect(parse('2025')).toEqual({ start: '2025-01-01', end: '2026-01-01', label: '2025 год' });
  });

  it('parses an inclusive day range in several notations', () => {
    const range = { start: '2026-07-01', end: '2026-08-01' };
    expect(parse('01.07 31.07')).toMatchObject(range);
    expect(parse('01.07.2026-31.07.2026')).toMatchObject(range);
    expect(parse('с 01.07 по 31.07')).toMatchObject(range);
    expect(parse('2026-07-01 2026-07-31')).toMatchObject(range);
  });

  it('moves a range start without a year across New Year', () => {
    expect(parse('15.12 10.01')).toMatchObject({ start: '2025-12-15', end: '2026-01-11' });
  });

  it('rejects nonsense and reversed ranges', () => {
    expect(parse('13')).toBeNull();
    expect(parse('вторник')).toBeNull();
    expect(parse('31.07.2026 01.07.2026')).toBeNull();
    expect(parse('32.07')).toBeNull();
  });
});
