// @vitest-environment jsdom
// Story 31: parcels with only past permits lead with what they have. Real DOB
// permits and filings (Dec 24, 2026).
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgres://u:p@localhost/db';
});
vi.mock('../src/services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});
vi.mock('../src/hooks/useOlderPermits', () => ({ useOlderPermits: () => ({ permits: [], filings: [] }) }));
vi.mock('../src/components/MapView', () => ({ default: () => null }));

import ParcelDetailSheet from '../src/components/ParcelDetailSheet';
import { buildDescription, buildTitle } from '../api/render-parcel';
import { attachFilings, collapseFilings } from '../lib/jobFilings';
import { historyWindowStart } from '../lib/historyWindow';
import { renderParcelApp } from '../src/entry-server';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { describePastPermits, summarizeParcel } from '../src/services/parcelSummary';
import type { Parcel, Permit } from '../src/types';

const NOW = '2026-12-24';
/** inWindow: only the permits our table holds, as the page gets them. */
function parcelOf(bbl: string, dir = 'pastOnly', inWindow = false): Parcel {
  const { permits, filings } = JSON.parse(readFileSync(resolve(process.cwd(), `src/test/${dir}/${bbl}.json`), 'utf8'));
  const rows = inWindow
    ? permits.filter((r: { issued_date: string }) => r.issued_date >= historyWindowStart(NOW))
    : permits;
  return groupRowsIntoParcels(attachFilings(rows, collapseFilings(filings)))[0];
}
const sheet = (parcel: Parcel) =>
  render(<ParcelDetailSheet parcel={parcel} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
const NOTHING = /no active/i;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${NOW}T17:00:00Z`) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('page title', () => {
  it('665 Ocean Pkwy: one permit, signed off, with its date', () => {
    expect(buildTitle(parcelOf('3054210006', 'pastOnly', true))).toBe(
      '665 Ocean Pkwy, Brooklyn · Boiler equipment permit, signed off Jan 2026 | City Permits',
    );
  });

  it('2920 Bruner Ave: one permit, expired without a sign-off', () => {
    expect(buildTitle(parcelOf('2047910040', 'pastOnly', true))).toBe(
      '2920 Bruner Ave, Bronx · Construction fence permit, expired Sep 2025 | City Permits',
    );
  });

  it('several past permits: the latest one, never a number', () => {
    const title = buildTitle(parcelOf('2047910040'));
    expect(title).toBe('2920 Bruner Ave, Bronx · Past permits, latest for a construction fence | City Permits');
    expect(buildTitle(parcelOf('3054210006'))).toContain('· Past permits, latest for a boiler |');
  });

  it('active permits: as before', () => {
    expect(buildTitle(parcelOf('4005680043', 'past'))).toMatch(/· 5 active permits \| City Permits$/);
  });

  it('a sign-off date only when it is the permit’s own', () => {
    const [permit] = parcelOf('3054210006', 'pastOnly', true).permitHistory;
    const filings = parcelOf('3054210006').pastFilings!;
    const of = (o: Partial<Permit>, f = filings) => describePastPermits([{ ...permit, ...o }], f);
    expect(of({})).toBe('Boiler equipment permit, signed off Jan 2026');
    expect(of({}, [])).toBe('Boiler equipment permit, signed off');
    expect(of({ jobFilingNumber: 'B01163193-S1' })).toBe('Boiler equipment permit, signed off');
    expect(of({ workType: 'Sprinklers', permitStatus: 'Permit Issued', expiredDate: '' })).toBe('Sprinkler permit');
    expect(of({ workType: '', permitStatus: 'Permit Issued' })).toBe('Permit, expired Jan 2026');
  });
});

describe('description for search engines', () => {
  it('starts with the latest permit, also when it has no expiration', () => {
    const p = parcelOf('3054210006', 'pastOnly', true);
    expect(summarizeParcel(p)).toBe('The most recent permit here, for a boiler, ran through January 2026.');
    const undated = { ...p, permitHistory: [{ ...p.permitHistory[0], expiredDate: '' }] };
    expect(summarizeParcel(undated)).toBeNull();
    expect(buildDescription(undated)).toBe('The last DOB permit here, for boiler equipment work, was issued Jan 31, 2025.');
    expect(buildDescription(p)).not.toMatch(NOTHING);
  });
});

describe('sheet', () => {
  it('summary, then Permit History, open; no What’s Being Built Here and no empty message', () => {
    for (const [bbl, inWindow] of [['3054210006', true], ['2047910040', true], ['2047910040', false]] as const) {
      sheet(parcelOf(bbl, 'pastOnly', inWindow));
      const [first, second] = document.querySelector('.cp-sheet-content')!.children;
      expect(first.className).toBe('cp-summary-card');
      expect(second.querySelector('.cp-section-title')!.textContent).toBe('Permit History');
      expect(second.querySelector('.cp-section-header')!.getAttribute('aria-expanded')).toBe('true');
      expect(document.body.textContent).not.toContain("What's Being Built Here");
      expect(document.body.textContent).not.toMatch(NOTHING);
      cleanup();
    }
  });

  it('is in the server HTML', () => {
    const html = renderParcelApp(parcelOf('3054210006', 'pastOnly', true));
    expect(html).toContain('Permit History');
    expect(html).toContain('Boiler');
    expect(html).not.toMatch(NOTHING);
  });

  it('a parcel with active permits keeps its first section', () => {
    sheet(parcelOf('4005680043', 'past'));
    expect(document.querySelector('.cp-section-title')!.textContent).toMatch(/^What's Being Built Here/);
  });
});
