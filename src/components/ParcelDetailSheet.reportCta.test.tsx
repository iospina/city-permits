// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// "Full building report" call to action on the parcel sheet (Dec 2026),
// next to Save and Share.
// Scenarios from the "Full building report entry point" user story. The
// "own devices are excluded" scenario lives in services/analytics.test.ts,
// because the opt-out works by never loading PostHog.
// ---------------------------------------------------------------------------

import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});

import ParcelDetailSheet, { type ParcelSheetEntrySource } from './ParcelDetailSheet';
import { useSavedParcels } from '../hooks/useSavedParcels';
import { groupRowsIntoParcels } from '../services/parcelGrouping';
import { track, AnalyticsEvents } from '../services/analytics';
import type { Parcel, RawPermitRow } from '../types';

// ---- Fixtures ---------------------------------------------------------------

function parcelFixture(bbl: string, permits: number): Parcel {
  const rows = Array.from({ length: Math.max(permits, 1) }, (_, i) => ({
    borough: 'Brooklyn',
    bbl,
    bin: '3000000',
    house_no: '100',
    street_name: 'PROSPECT PARK WEST',
    nta: 'Park Slope',
    job_filing_number: `B0${bbl}-I${i}`,
    work_permit: `B0${bbl}-I${i}-GC`,
    tracking_number: `T${bbl}${i}`,
    permit_status: 'Permit Issued',
    filing_reason: 'Initial Permit',
    work_type: 'General Construction',
    job_description: 'Interior renovation.',
    issued_date: '2026-11-01T00:00:00.000',
    // permits = 0 gives an expired-only parcel (empty state).
    expired_date: permits > 0 ? '2099-01-01T00:00:00.000' : '2020-01-01T00:00:00.000',
    latitude: '40.67',
    longitude: '-73.97',
  })) as unknown as RawPermitRow[];
  return groupRowsIntoParcels(rows)[0];
}

const P = parcelFixture('3030410025', 3); // the BBL in the story
const Q = parcelFixture('3010180080', 1);
const EMPTY = parcelFixture('3029770001', 0);

let openParcel: (p: Parcel | null) => void = () => {};

function Harness({ initial, source = 'map' }: { initial: Parcel; source?: ParcelSheetEntrySource }) {
  const { savedParcelIds, setSaved } = useSavedParcels();
  const [selected, setSelected] = useState<Parcel | null>(initial);
  openParcel = setSelected;
  return selected ? (
    <ParcelDetailSheet
      parcel={selected}
      source={source}
      saved={savedParcelIds.has(selected.parcelId)}
      onClose={() => setSelected(null)}
      onBookmarkToggle={setSaved}
    />
  ) : null;
}

const cta = () =>
  [...document.querySelectorAll('a')].find((a) => a.textContent?.includes('Full building report')) as
    | HTMLAnchorElement
    | undefined;
const events = (name: string) => vi.mocked(track).mock.calls.filter(([n]) => n === name);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.mocked(track).mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

// ---- Scenarios ----------------------------------------------------------------

describe('Full building report call to action', () => {
  it.each(['map', 'search', 'share_link'] as const)(
    'appears next to Save and Share, above the permit list, when opened from %s',
    (source) => {
      render(<StrictMode><Harness initial={P} source={source} /></StrictMode>);
      const link = cta();
      expect(link).toBeTruthy();
      expect(link!.textContent?.replace('description', '').trim()).toBe('Full building report');

      // In the action row with Save and Share, in the fixed sheet header.
      const row = document.querySelector('.cp-action-pills')!;
      expect(row.contains(link!)).toBe(true);
      expect(row.contains(document.querySelector('[data-cp-bookmark]'))).toBe(true);
      expect(link!.className).toBe('cp-pill'); // secondary, same as Save/Share

      // Not inside the scrolling content: visible as soon as the sheet opens.
      const content = document.querySelector('.cp-sheet-content')!;
      expect(content.contains(link!)).toBe(false);
      expect(
        link!.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    },
  );

  it('is in the server-rendered HTML of a /parcel/{bbl} page', () => {
    const html = renderToString(<Harness initial={P} source="share_link" />);
    expect(html).toContain('Full building report');
  });

  it('is visible without expanding any section, even with the permit list collapsed', () => {
    render(<Harness initial={P} />);
    // What's Being Built Here is open by default; collapse it.
    fireEvent.click(document.querySelector('.cp-section-header')!);
    expect(document.querySelector('.cp-section-header')!.getAttribute('aria-expanded')).toBe('false');
    expect(cta()).toBeTruthy();
    expect(cta()!.closest('[hidden], details:not([open])')).toBeNull();
  });

  it('also appears on a parcel with no active permits', () => {
    render(<Harness initial={EMPTY} />);
    expect(document.body.textContent).toContain('No active construction permits');
    expect(cta()).toBeTruthy();
  });

  it('opens the price page in a new tab with src=citypermits and the bbl', () => {
    render(<Harness initial={P} />);
    const url = new URL(cta()!.href);
    expect(url.origin + url.pathname).toBe('https://nyc-building-reports.vercel.app/');
    expect(url.searchParams.get('src')).toBe('citypermits');
    expect(url.searchParams.get('bbl')).toBe('3030410025');
    expect(cta()!.target).toBe('_blank');
    expect(cta()!.rel).toContain('noopener');
    // No price on the button.
    expect(cta()!.textContent).not.toMatch(/\$|\d/);
  });

  it('passes the address shown on the sheet (story 13)', () => {
    render(<Harness initial={P} />);
    const url = new URL(cta()!.href);
    expect(url.searchParams.get('address')).toBeTruthy();
    expect(document.querySelector('.cp-sheet-address')!.textContent).toContain(
      url.searchParams.get('address')!.split(',')[0],
    );
  });

  it('carries the opt-out to Building Reports only on own devices, at click time (story 13)', () => {
    render(<Harness initial={P} />);
    fireEvent.click(cta()!);
    expect(new URL(cta()!.href).searchParams.get('internal')).toBeNull();
    cleanup();

    localStorage.setItem('ce_internal_opt_out', '1');
    render(<Harness initial={P} />);
    // The rendered link stays the same as the server-rendered one...
    expect(new URL(cta()!.href).searchParams.get('internal')).toBeNull();
    // ...and gains internal=1 when clicked.
    fireEvent.click(cta()!);
    expect(new URL(cta()!.href).searchParams.get('internal')).toBe('1');
    localStorage.removeItem('ce_internal_opt_out');
  });

  it('a click fires exactly one report_cta_clicked with bbl, entry path and active permits', () => {
    render(<StrictMode><Harness initial={P} source="search" /></StrictMode>);
    fireEvent.click(cta()!);
    expect(events(AnalyticsEvents.REPORT_CTA_CLICKED)).toEqual([
      [
        AnalyticsEvents.REPORT_CTA_CLICKED,
        { parcelId: P.parcelId, bbl: '3030410025', entry_source: 'search', active_permits: 3 },
      ],
    ]);
  });

  it('impressions: exactly one report_cta_shown per parcel view, a new one on switch', () => {
    render(<StrictMode><Harness initial={P} source="share_link" /></StrictMode>);
    expect(events(AnalyticsEvents.REPORT_CTA_SHOWN)).toEqual([
      [
        AnalyticsEvents.REPORT_CTA_SHOWN,
        { parcelId: P.parcelId, bbl: P.bbl, entry_source: 'share_link', active_permits: 3 },
      ],
    ]);

    act(() => openParcel(Q));
    const shown = events(AnalyticsEvents.REPORT_CTA_SHOWN);
    expect(shown).toHaveLength(2);
    expect(shown[1][1]).toMatchObject({ bbl: Q.bbl, active_permits: 1 });

    // Re-rendering the same parcel (e.g. saving it) is not a new view.
    fireEvent.click(document.querySelector('[data-cp-bookmark]')!);
    expect(events(AnalyticsEvents.REPORT_CTA_SHOWN)).toHaveLength(2);

    // Closing and opening again is a new view.
    act(() => openParcel(null));
    act(() => openParcel(Q));
    expect(events(AnalyticsEvents.REPORT_CTA_SHOWN)).toHaveLength(3);
  });

  it('works alongside the watch prompt, and each keeps working', () => {
    render(<StrictMode><Harness initial={P} /></StrictMode>);
    // Saving the parcel brings up the watch prompt.
    fireEvent.click(document.querySelector('[data-cp-bookmark]')!);
    const watchYes = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Yes');
    expect(watchYes).toBeTruthy();
    expect(cta()).toBeTruthy();

    // Report click does not touch the watch prompt.
    fireEvent.click(cta()!);
    expect(events(AnalyticsEvents.REPORT_CTA_CLICKED)).toHaveLength(1);
    expect([...document.querySelectorAll('a')].some((a) => a.textContent === 'Yes')).toBe(true);

    // Dismissing the watch prompt leaves the report link in place.
    const noThanks = [...document.querySelectorAll('button')].find((b) => b.textContent === 'No thanks')!;
    fireEvent.click(noThanks);
    expect(events(AnalyticsEvents.WATCH_PROMPT_DISMISSED)).toHaveLength(1);
    expect([...document.querySelectorAll('a')].some((a) => a.textContent === 'Yes')).toBe(false);
    expect(cta()).toBeTruthy();
    expect(events(AnalyticsEvents.REPORT_CTA_CLICKED)).toHaveLength(1);
  });
});
