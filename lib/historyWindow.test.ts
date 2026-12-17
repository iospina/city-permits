import { describe, expect, it } from 'vitest';
import { historyWindowStart, inHistoryWindow } from './historyWindow';

describe('history window (story 23)', () => {
  it('starts on the same calendar day two years back', () => {
    expect(historyWindowStart('2026-12-17')).toBe('2024-12-17');
  });

  it('Feb 29 falls back to Feb 28 when that year has none', () => {
    expect(historyWindowStart('2028-02-29')).toBe('2026-02-28');
    expect(historyWindowStart('2030-02-28')).toBe('2028-02-28');
  });

  it('includes its first day, excludes the day before and bad dates', () => {
    expect(inHistoryWindow('2024-12-17T00:00:00.000', '2026-12-17')).toBe(true);
    expect(inHistoryWindow('2024-12-16T00:00:00.000', '2026-12-17')).toBe(false);
    expect(inHistoryWindow('', '2026-12-17')).toBe(false);
    expect(inHistoryWindow(undefined, '2026-12-17')).toBe(false);
  });
});
