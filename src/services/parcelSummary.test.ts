// Story 25: one-line summary templates, on real DOB NOW permits.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { groupRowsIntoParcels } from './parcelGrouping';
import { permitsFingerprint, summarizeParcel, summaryParts } from './parcelSummary';
import { EXPIRED_ONLY_ROWS } from '../test/expiredFixtures';
import type { RawPermitRow } from '../types';

const NOW = new Date('2026-12-17T15:00:00Z');
const parcel = (bbl: string) =>
  groupRowsIntoParcels(
    JSON.parse(readFileSync(resolve(process.cwd(), `src/test/summary/${bbl}.json`), 'utf8')) as RawPermitRow[],
  )[0];

describe('parcel summary (story 25)', () => {
  it('4005680043: a new building cited by NB job number, at the plumbing and sprinkler stage', () => {
    expect(summarizeParcel(parcel('4005680043'), NOW)).toBe(
      'New building, now at the plumbing and sprinkler stage. Permits run through May 2027.',
    );
  });

  it('1011110001: active permits with no NB citation use the neutral phrase', () => {
    const text = summarizeParcel(parcel('1011110001'), NOW)!;
    expect(text).toBe('Work here is at the general construction, mechanical and other stages. Permits run through November 2027.');
    expect(text.toLowerCase()).not.toContain('new building');
  });

  it('1006740001 (281 11th Ave): no NB citation, neutral phrase', () => {
    expect(summarizeParcel(parcel('1006740001'), NOW)).toBe(
      'Work here is at the plumbing and structural stage. Permits run through October 2027.',
    );
  });

  it('1000070035: only past permits, says when the most recent one ran through', () => {
    expect(summarizeParcel(parcel('1000070035'), NOW)).toBe(
      'The most recent permit here, for mechanical systems, ran through November 2026.',
    );
  });

  it('3029770001: expired-only fixture', () => {
    const p = groupRowsIntoParcels(EXPIRED_ONLY_ROWS)[0];
    expect(summarizeParcel(p, NOW)).toBe('The most recent permit here, for plumbing, ran through March 2026.');
  });

  it('never promises when work ends, never stories or use, no em dashes', () => {
    for (const b of ['4005680043', '1011110001', '1006740001', '1000070035']) {
      const t = summarizeParcel(parcel(b), NOW)!;
      expect(t).not.toMatch(/finish|complete|come down|story|stories|residential|—/i);
      expect(t.split('. ').length).toBeLessThanOrEqual(2);
    }
  });

  it('only site protection: names it instead of a stage', () => {
    const p = parcel('4005680043');
    const shedOnly = { ...p, activePermits: p.activePermits.filter((x) => x.workType === 'Sidewalk Shed'), permitHistory: [] };
    shedOnly.activePermits = shedOnly.activePermits.map((x) => ({ ...x, expiredDate: '2027-02-01T00:00:00.000' }));
    expect(summarizeParcel(shedOnly, NOW)).toBe('Permits here are for a sidewalk shed. The permit runs through February 2027.');
  });

  it('no permits: no summary', () => {
    const p = parcel('4005680043');
    expect(summarizeParcel({ ...p, activePermits: [], permitHistory: [] }, NOW)).toBeNull();
  });

  it('fingerprint ignores order and changes when a permit changes', () => {
    const p = parcel('4005680043');
    const reversed = { ...p, activePermits: [...p.activePermits].reverse() };
    expect(permitsFingerprint(reversed)).toBe(permitsFingerprint(p));
    const changed = { ...p, activePermits: p.activePermits.map((x, i) => (i === 0 ? { ...x, expiredDate: '2028-01-01' } : x)) };
    expect(permitsFingerprint(changed)).not.toBe(permitsFingerprint(p));
  });
});

describe('summaryParts', () => {
  const em = (t: string) => summaryParts(t).filter((p) => p.em).map((p) => p.text);

  it('sets the kinds of work and the date in medium, not "and other stages"', () => {
    expect(em('Work here is at the general construction, mechanical and other stages. Permits run through November 2027.'))
      .toEqual(['general construction', 'mechanical', 'November 2027']);
  });

  it('sets "New building" in medium', () => {
    expect(em('New building, now at the plumbing and sprinkler stage. Permits run through May 2027.'))
      .toEqual(['New building', 'plumbing', 'sprinkler', 'May 2027']);
  });

  it('past-only and protection sentences: the noun without its article', () => {
    expect(em('The most recent permit here, for mechanical systems, ran through November 2026.'))
      .toEqual(['mechanical systems', 'November 2026']);
    expect(em('Permits here are for a sidewalk shed. The permit runs through March 2027.'))
      .toEqual(['sidewalk shed', 'March 2027']);
  });

  it('keeps every character of the text', () => {
    const t = 'New building, now at the plumbing and sprinkler stage. Permits run through May 2027.';
    expect(summaryParts(t).map((p) => p.text).join('')).toBe(t);
  });
});
