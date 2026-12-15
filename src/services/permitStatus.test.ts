// ---------------------------------------------------------------------------
// Story 14: a permit is active through its whole expiration day, New York time.
// ---------------------------------------------------------------------------

import { describe, expect, it } from 'vitest';
import { isPermitActive } from './permitStatus';
import { nycToday } from '../../lib/nycDate';

const EXP = '2026-12-15T00:00:00.000'; // DOB format, date only
const at = (iso: string) => new Date(iso);

describe('nycToday', () => {
  it('uses New York\'s calendar day, not UTC\'s', () => {
    // 7:30 PM in New York on Dec 14 is already Dec 15 in UTC.
    expect(nycToday(at('2026-12-15T00:30:00Z'))).toBe('2026-12-14');
    // Summer (EDT): 8:30 PM on Jul 1 is Jul 2 in UTC.
    expect(nycToday(at('2026-07-02T00:30:00Z'))).toBe('2026-07-01');
    expect(nycToday(at('2026-12-15T05:00:00Z'))).toBe('2026-12-15'); // midnight NY
  });
});

describe('isPermitActive (story 14)', () => {
  it('is active the evening before it expires (7 PM to midnight New York)', () => {
    for (const t of ['2026-12-15T00:00:00Z', '2026-12-15T02:00:00Z', '2026-12-15T04:59:00Z']) {
      expect(isPermitActive('Permit Issued', EXP, at(t))).toBe(true);
    }
  });

  it('is active all day on its expiration day, New York time', () => {
    for (const t of ['2026-12-15T05:00:00Z', '2026-12-15T14:00:00Z', '2026-12-16T04:59:00Z']) {
      expect(isPermitActive('Permit Issued', EXP, at(t))).toBe(true);
    }
  });

  it('expires at midnight New York time the next day', () => {
    expect(isPermitActive('Permit Issued', EXP, at('2026-12-16T05:00:00Z'))).toBe(false);
  });

  it('keeps the other rules', () => {
    const now = at('2026-12-15T14:00:00Z');
    expect(isPermitActive('Signed-off', '2027-01-01T00:00:00.000', now)).toBe(false);
    expect(isPermitActive('Permit Issued', null, now)).toBe(true);
    expect(isPermitActive('Permit Issued', '', now)).toBe(true);
    expect(isPermitActive('Permit Issued', 'not a date', now)).toBe(true);
    expect(isPermitActive('Permit Issued', '2026-12-14T00:00:00.000', now)).toBe(false);
  });
});
