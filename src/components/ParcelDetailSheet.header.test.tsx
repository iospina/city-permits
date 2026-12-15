// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 15: the sheet scrolls under a sticky title bar that turns to frosted
// glass once content is beneath it. Layout and blur are checked in a browser;
// this covers the structure and the state changes.
// ---------------------------------------------------------------------------

import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});

import ParcelDetailSheet from './ParcelDetailSheet';
import { groupRowsIntoParcels } from '../services/parcelGrouping';
import type { Parcel, RawPermitRow } from '../types';

function parcel(bbl: string): Parcel {
  const row = {
    borough: 'Brooklyn', bbl, bin: '3000000', house_no: '423', street_name: '11TH STREET',
    nta: 'Park Slope', job_filing_number: `B0${bbl}-I1`, work_permit: `B0${bbl}-I1-GC`,
    permit_status: 'Permit Issued', filing_reason: 'Initial Permit', work_type: 'General Construction',
    job_description: 'Interior renovation.', issued_date: '2026-11-01T00:00:00.000',
    expired_date: '2099-01-01T00:00:00.000', latitude: '40.67', longitude: '-73.98',
  } as unknown as RawPermitRow;
  return groupRowsIntoParcels([row])[0];
}
const A = parcel('3010180080');
const B = parcel('3010180081');

const sheet = () => document.querySelector('.cp-sheet') as HTMLDivElement;
const bar = () => document.querySelector('.cp-sheet-bar')!;
function scrollTo(y: number) {
  sheet().scrollTop = y;
  fireEvent.scroll(sheet());
}

afterEach(cleanup);

describe('Parcel sheet title bar (story 15)', () => {
  const ui = (p: Parcel) => (
    <ParcelDetailSheet parcel={p} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />
  );

  it('keeps the address and close in the bar; context and actions scroll under it', () => {
    render(ui(A));
    expect(bar().querySelector('.cp-sheet-address')).toBeTruthy();
    expect(bar().querySelector('[aria-label="Close"]')).toBeTruthy();
    expect(bar().querySelector('.cp-sheet-context')).toBeNull();
    expect(bar().querySelector('.cp-action-pills')).toBeNull();
    // Order in the scrolling sheet: bar, header (context + actions), content.
    const kids = [...sheet().children].map((c) => c.className.split(' ')[0]);
    expect(kids.slice(0, 3)).toEqual(['cp-sheet-bar', 'cp-sheet-header', 'cp-sheet-content']);
    expect(document.querySelector('.cp-sheet-header .cp-action-pills')).toBeTruthy();
  });

  it('turns frosted once scrolled, and back to plain at the top', () => {
    render(ui(A));
    expect(bar().classList.contains('cp-sheet-bar--scrolled')).toBe(false);
    scrollTo(40);
    expect(bar().classList.contains('cp-sheet-bar--scrolled')).toBe(true);
    scrollTo(0);
    expect(bar().classList.contains('cp-sheet-bar--scrolled')).toBe(false);
  });

  it('a new parcel opens at the top with a plain bar', () => {
    const { rerender } = render(ui(A));
    scrollTo(120);
    rerender(ui(B));
    expect(sheet().scrollTop).toBe(0);
    expect(bar().classList.contains('cp-sheet-bar--scrolled')).toBe(false);
  });

  it('the three actions keep their markup, labels and order', () => {
    render(ui(A));
    const pills = [...document.querySelectorAll('.cp-action-pills > .cp-pill')];
    expect(pills.map((p) => p.textContent!.replace(/bookmark|share|description/, '').trim())).toEqual([
      'Save',
      'Share',
      'Full building report',
    ]);
    expect(pills[0].hasAttribute('data-cp-bookmark')).toBe(true);
  });
});
