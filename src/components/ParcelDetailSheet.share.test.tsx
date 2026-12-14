// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 11: every Share tap is tracked, cancelled or not.
// ---------------------------------------------------------------------------

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});

import ParcelDetailSheet, { type ParcelSheetEntrySource } from './ParcelDetailSheet';
import { groupRowsIntoParcels } from '../services/parcelGrouping';
import { track, AnalyticsEvents } from '../services/analytics';
import type { RawPermitRow } from '../types';

const row = {
  borough: 'Brooklyn',
  bbl: '3010180080',
  bin: '3000000',
  house_no: '423',
  street_name: '11TH STREET',
  nta: 'Park Slope',
  job_filing_number: 'B03010180080-I1',
  work_permit: 'B03010180080-I1-GC',
  permit_status: 'Permit Issued',
  filing_reason: 'Initial Permit',
  work_type: 'General Construction',
  job_description: 'Interior renovation.',
  issued_date: '2026-11-01T00:00:00.000',
  expired_date: '2099-01-01T00:00:00.000',
  latitude: '40.67',
  longitude: '-73.98',
} as unknown as RawPermitRow;
const P = groupRowsIntoParcels([row])[0];

function renderSheet(source: ParcelSheetEntrySource = 'map') {
  render(
    <ParcelDetailSheet
      parcel={P}
      source={source}
      saved={false}
      onClose={() => {}}
      onBookmarkToggle={() => {}}
    />,
  );
}

const shareButton = () =>
  [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Share'),
  ) as HTMLButtonElement;

const calls = (name: string) =>
  vi.mocked(track).mock.calls.filter(([n]) => n === name);

async function tapShare() {
  await act(async () => {
    fireEvent.click(shareButton());
  });
}

const nav = navigator as unknown as Record<string, unknown>;

beforeEach(() => {
  vi.mocked(track).mockClear();
});
afterEach(() => {
  cleanup();
  delete nav.share;
  delete nav.clipboard;
});

describe('Share tracking (story 11)', () => {
  it('records one share_clicked per tap with parcel, entry path and method', async () => {
    nav.clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
    renderSheet('search');
    await tapShare();
    expect(calls(AnalyticsEvents.SHARE_CLICKED)).toEqual([
      [
        AnalyticsEvents.SHARE_CLICKED,
        { parcelId: P.parcelId, bbl: P.bbl, entry_source: 'search', method: 'clipboard' },
      ],
    ]);
    await tapShare();
    expect(calls(AnalyticsEvents.SHARE_CLICKED)).toHaveLength(2);
  });

  it('counts a cancelled native share as a tap but not as a share', async () => {
    nav.share = vi.fn().mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    renderSheet('share_link');
    await tapShare();
    expect(calls(AnalyticsEvents.SHARE_CLICKED)).toEqual([
      [
        AnalyticsEvents.SHARE_CLICKED,
        { parcelId: P.parcelId, bbl: P.bbl, entry_source: 'share_link', method: 'native' },
      ],
    ]);
    expect(calls(AnalyticsEvents.SHARE_LINK_COPIED)).toHaveLength(0);
  });

  it('records both events once for a completed native share', async () => {
    nav.share = vi.fn().mockResolvedValue(undefined);
    renderSheet();
    await tapShare();
    expect(calls(AnalyticsEvents.SHARE_CLICKED)).toHaveLength(1);
    expect(calls(AnalyticsEvents.SHARE_LINK_COPIED)).toEqual([
      [AnalyticsEvents.SHARE_LINK_COPIED, { parcelId: P.parcelId, bbl: P.bbl, outcome: 'native_share' }],
    ]);
  });

  it('records both events once for a copied link, share_link_copied unchanged', async () => {
    nav.clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
    renderSheet();
    await tapShare();
    expect(calls(AnalyticsEvents.SHARE_CLICKED)).toHaveLength(1);
    expect(calls(AnalyticsEvents.SHARE_LINK_COPIED)).toEqual([
      [AnalyticsEvents.SHARE_LINK_COPIED, { parcelId: P.parcelId, bbl: P.bbl, outcome: 'clipboard' }],
    ]);
  });

  it('fires share_clicked before the share sheet opens', async () => {
    let clickedBeforeSheet = false;
    nav.share = vi.fn().mockImplementation(() => {
      clickedBeforeSheet = calls(AnalyticsEvents.SHARE_CLICKED).length === 1;
      return Promise.resolve();
    });
    renderSheet();
    await tapShare();
    expect(clickedBeforeSheet).toBe(true);
  });
});
