// @vitest-environment jsdom
// Story 25: the summary card on the parcel sheet.
import { cleanup, render, screen } from '@testing-library/react';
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

import ParcelDetailSheet from '../src/components/ParcelDetailSheet';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { track, AnalyticsEvents } from '../src/services/analytics';
import { hashPermits, parcelForSummary } from '../lib/summaries';
import { summarizeParcel } from '../src/services/parcelSummary';

const rows = JSON.parse(readFileSync(resolve(process.cwd(), 'src/test/summary/4005680043.json'), 'utf8'));
const P = groupRowsIntoParcels(rows)[0];
const sheet = (p = P) =>
  render(<ParcelDetailSheet parcel={p} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);

beforeEach(() => vi.mocked(track).mockClear());
afterEach(cleanup);

describe('summary card (story 25)', () => {
  it('shows the summary above What’s Being Built Here, with its source and date', () => {
    sheet({ ...P, summary: 'New building, now at the plumbing and sprinkler stage. Permits run through May 2027.', dataAsOf: '2026-12-16' });
    const card = document.querySelector('.cp-summary-card')!;
    expect(card.textContent).toContain('New building, now at the plumbing and sprinkler stage.');
    expect(card.textContent).toContain('Summarized from DOB permits · Updated Dec 16, 2026');
    const content = document.querySelector('.cp-sheet-content')!;
    expect(content.firstElementChild).toBe(card);
    expect(vi.mocked(track).mock.calls.filter(([n]) => n === AnalyticsEvents.SUMMARY_SHOWN)).toEqual([
      [AnalyticsEvents.SUMMARY_SHOWN, { bbl: '4005680043' }],
    ]);
  });

  it('computes the summary when the server did not send one', () => {
    sheet();
    expect(screen.getByText(/stage\. Permits run through/)).toBeTruthy();
  });

  it('no summary, no card and no event', () => {
    sheet({ ...P, summary: null });
    expect(document.querySelector('.cp-summary-card')).toBeNull();
    expect(vi.mocked(track).mock.calls.some(([n]) => n === AnalyticsEvents.SUMMARY_SHOWN)).toBe(false);
  });

  it('the nightly sync summarizes raw rows the same way the sheet does', () => {
    const now = new Date('2026-12-17T15:00:00Z');
    expect(summarizeParcel(parcelForSummary(rows), now)).toBe(summarizeParcel(P, now));
    expect(hashPermits(parcelForSummary(rows))).toBe(hashPermits(parcelForSummary([...rows].reverse())));
  });
});
