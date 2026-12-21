// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 22: saved buildings list.
// ---------------------------------------------------------------------------

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgres://u:p@localhost/db';
});
vi.mock('../src/services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});
vi.mock('../src/components/MapView', () => ({ default: () => null }));

import App from '../src/App';
import SavedList from '../src/components/SavedList';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { track, AnalyticsEvents } from '../src/services/analytics';
import {
  countNewPermits,
  latestIssuedDay,
  orderBySavedAt,
  SAVED_AT_PREFIX,
  SEEN_PREFIX,
} from '../src/services/savedMeta';
import type { RawPermitRow } from '../src/types';

function row(bbl: string, house: string, over: Partial<Record<string, string>> = {}): RawPermitRow {
  return {
    borough: 'MANHATTAN',
    bbl,
    bin: '1000000',
    house_no: house,
    street_name: 'WEST 20 STREET',
    nta: 'Chelsea',
    community_board: '104',
    council_district: '3',
    census_tract: '81',
    job_filing_number: `M${bbl}-I1`,
    work_permit: `M${bbl}-I1-PL`,
    tracking_number: `T${bbl}`,
    sequence_number: '1',
    permit_status: 'Permit Issued',
    filing_reason: 'Initial Permit',
    work_type: 'Plumbing',
    job_description: 'Plumbing work.',
    issued_date: '2026-01-10T00:00:00.000',
    expired_date: '2030-01-10T00:00:00.000',
    latitude: '40.742',
    longitude: '-73.995',
    ...over,
  } as unknown as RawPermitRow;
}

const A = '1000010001';
const B = '1000020002';
const ROWS: Record<string, RawPermitRow[]> = {
  [A]: [
    row(A, '100', { work_permit: 'A2', tracking_number: 'TA2', work_type: 'Structural', issued_date: '2026-11-20T00:00:00.000' }),
    row(A, '100', { work_permit: 'A1', tracking_number: 'TA1' }),
    // Expired: never counts as new, even when issued late.
    row(A, '100', { work_permit: 'A0', tracking_number: 'TA0', work_type: 'Sign', issued_date: '2026-11-25T00:00:00.000', expired_date: '2026-12-01T00:00:00.000' }),
  ],
  [B]: [row(B, '200')],
};
const parcelA = groupRowsIntoParcels(ROWS[A])[0];

const calls = (name: string) => vi.mocked(track).mock.calls.filter(([n]) => n === name);

beforeEach(() => {
  localStorage.clear();
  vi.mocked(track).mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn((u: RequestInfo | URL) => {
      const url = String(u);
      const bbl = Object.keys(ROWS).find((k) => url.includes(`/api/parcels/${k}`));
      return Promise.resolve(new Response(JSON.stringify(bbl ? ROWS[bbl] : []), { status: 200 }));
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function save(bbl: string, savedAt: string, seen?: string) {
  localStorage.setItem(`cp_saved_${bbl}`, 'true');
  localStorage.setItem(SAVED_AT_PREFIX + bbl, savedAt);
  if (seen !== undefined) localStorage.setItem(SEEN_PREFIX + bbl, seen);
}

describe('saved list data', () => {
  it('counts active permits issued after the last look, and nothing without a baseline', () => {
    expect(latestIssuedDay(parcelA)).toBe('2026-11-25');
    expect(countNewPermits(parcelA, '2026-11-01')).toBe(1);
    expect(countNewPermits(parcelA, '2026-11-20')).toBe(0);
    expect(countNewPermits(parcelA, null)).toBe(0);
  });

  it('lists the most recently saved first, older saves without a date last', () => {
    const at: Record<string, string | null> = { x: '2026-12-01T00:00:00Z', y: '2026-12-10T00:00:00Z', z: null };
    expect(orderBySavedAt(['z', 'x', 'y'], (id) => at[id])).toEqual(['y', 'x', 'z']);
  });
});

describe('SavedList', () => {
  const resolve = async (bbl: string) => ({ status: 'ok' as const, parcel: groupRowsIntoParcels(ROWS[bbl])[0] });

  it('explains how to save when the list is empty', () => {
    render(<SavedList savedIds={[]} resolveParcel={resolve} onOpenParcel={() => {}} onDelete={() => {}} onClose={() => {}} />);
    expect(screen.getByText(/Places you save appear here/)).toBeTruthy();
    expect(screen.getByText(/tap Save/)).toBeTruthy();
  });

  it('shows address, neighborhood and borough, active permits and the new tag, in the given order', async () => {
    localStorage.setItem(SEEN_PREFIX + A, '2026-11-01');
    localStorage.setItem(SEEN_PREFIX + B, '2026-11-01');
    const onOpen = vi.fn();
    const onDelete = vi.fn();
    render(<SavedList savedIds={[B, A]} resolveParcel={resolve} onOpenParcel={onOpen} onDelete={onDelete} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText('100 West 20th St')).toBeTruthy());
    const rows = [...document.querySelectorAll('.cp-saved-row')];
    expect(rows.map((r) => r.querySelector('.cp-saved-row-title')?.textContent)).toEqual(['200 West 20th St', '100 West 20th St']);
    expect(rows[1].textContent).toContain('Chelsea, Manhattan');
    expect(rows[1].textContent).toContain('2 active permits');
    expect(rows[1].textContent).toContain('1 new');
    expect(rows[0].textContent).toContain('1 active permit');
    expect(rows[0].querySelector('.cp-saved-new')).toBeNull();

    fireEvent.click(within(rows[1] as HTMLElement).getByText('100 West 20th St'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ bbl: A }), 1);
    fireEvent.click(screen.getByLabelText('Delete 200 West 20th St from Places'));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Delete from Places?' })).toBeTruthy();
    // Rendered outside the panel, which fits its content and would clip it (iPad, one place).
    expect(screen.getByRole('dialog', { name: 'Delete from Places?' }).closest('.cp-sheet')).toBeNull();
    fireEvent.click(screen.getByText('Delete'));
    expect(onDelete).toHaveBeenCalledWith(B);
  });

  it('a place that fails to load retries when tapped', async () => {
    let fail = true;
    const flaky = async (bbl: string) =>
      fail ? { status: 'error' as const } : { status: 'ok' as const, parcel: groupRowsIntoParcels(ROWS[bbl])[0] };
    render(<SavedList savedIds={[B]} resolveParcel={flaky} onOpenParcel={() => {}} onDelete={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText(/Couldn't load this place/)).toBeTruthy());
    fail = false;
    fireEvent.click(screen.getByText(/Couldn't load this place/));
    await waitFor(() => expect(screen.getByText('200 West 20th St')).toBeTruthy());
  });

  it('a building saved before the list existed starts with no new tag', async () => {
    render(<SavedList savedIds={[A]} resolveParcel={resolve} onOpenParcel={() => {}} onDelete={() => {}} onClose={() => {}} />);
    await waitFor(() => expect(screen.getByText('2 active permits')).toBeTruthy());
    expect(document.querySelector('.cp-saved-new')).toBeNull();
    expect(localStorage.getItem(SEEN_PREFIX + A)).toBe('2026-11-25');
  });
});

describe('Saved list in the app', () => {
  it('shows the count, opens the list, opens a building, clears its new tag', async () => {
    save(B, '2026-12-01T10:00:00Z', '2026-11-01');
    save(A, '2026-12-10T10:00:00Z', '2026-11-01');
    render(<App />);

    const control = screen.getByLabelText('Saved Places, 2');
    expect(control.textContent).toContain('2');

    fireEvent.click(control);
    expect(calls(AnalyticsEvents.SAVED_LIST_OPENED)).toEqual([[AnalyticsEvents.SAVED_LIST_OPENED, { count: 2 }]]);
    await waitFor(() => expect(screen.getByText('1 new')).toBeTruthy());
    // Most recently saved (A) first.
    expect(document.querySelector('.cp-saved-row-title')?.textContent).toBe('100 West 20th St');

    fireEvent.click(screen.getByText('100 West 20th St'));
    expect(calls(AnalyticsEvents.SAVED_LIST_ITEM_OPENED)).toEqual([
      [AnalyticsEvents.SAVED_LIST_ITEM_OPENED, { bbl: A, had_new: true, new_count: 1 }],
    ]);
    await waitFor(() => expect(document.querySelector('.cp-sheet-address')?.textContent).toBe('100 West 20th St'));
    expect(document.querySelector('[data-cp-bookmark]')?.getAttribute('aria-pressed')).toBe('true');
    expect(calls(AnalyticsEvents.PARCEL_DETAIL_VIEWED).at(-1)?.[1]).toMatchObject({ entry_source: 'saved_list' });
    // Opening the sheet records the permits as seen.
    expect(localStorage.getItem(SEEN_PREFIX + A)).toBe('2026-11-25');

    // Closing the sheet goes back to the list (story 28), new tag cleared.
    fireEvent.click(screen.getByLabelText('Close'));
    await waitFor(() => expect(screen.getAllByText(/active permit/)).toHaveLength(2));
    expect(screen.getByRole('region', { name: 'Saved Places' })).toBeTruthy();
    expect(screen.queryByText('1 new')).toBeNull();
  });

  it('a place removed from its sheet is gone from the list it returns to (story 28)', async () => {
    save(A, '2026-12-10T10:00:00Z', '2026-11-01');
    save(B, '2026-12-01T10:00:00Z', '2026-11-01');
    render(<App />);
    fireEvent.click(screen.getByLabelText('Saved Places, 2'));
    await waitFor(() => expect(screen.getByText('100 West 20th St')).toBeTruthy());
    fireEvent.click(screen.getByText('100 West 20th St'));
    await waitFor(() => expect(document.querySelector('[data-cp-bookmark]')?.getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(document.querySelector('[data-cp-bookmark]') as HTMLElement);
    fireEvent.click(screen.getByLabelText('Close'));
    await waitFor(() => expect(screen.getByText('200 West 20th St')).toBeTruthy());
    expect(screen.queryByText('100 West 20th St')).toBeNull();
  });

  it('closing the list, or a sheet opened another way, goes back to the map (story 28)', async () => {
    save(A, '2026-12-10T10:00:00Z', '2026-11-01');
    window.history.replaceState(null, '', `/parcel/${A}`);
    render(<App />);
    await waitFor(() => expect(document.querySelector('[data-cp-bookmark]')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Close'));
    expect(screen.queryByRole('region', { name: 'Saved Places' })).toBeNull();

    fireEvent.click(screen.getByLabelText('Saved Places, 1'));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Saved Places' })).toBeTruthy());
    fireEvent.click(screen.getAllByLabelText('Close').at(-1) as HTMLElement);
    expect(screen.queryByRole('region', { name: 'Saved Places' })).toBeNull();
  });

  it('deleting asks first, then takes the place off the list', async () => {
    save(A, '2026-12-10T10:00:00Z', '2026-11-01');
    save(B, '2026-12-01T10:00:00Z', '2026-11-01');
    render(<App />);
    fireEvent.click(screen.getByLabelText('Saved Places, 2'));
    await waitFor(() => expect(screen.getByText('1 new')).toBeTruthy());
    expect(document.querySelector('.cp-saved-toggle .material-symbols-outlined')?.textContent).toBe('bookmark_check');

    // Cancel: nothing changes.
    fireEvent.click(screen.getByLabelText('Delete 100 West 20th St from Places'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(localStorage.getItem(`cp_saved_${A}`)).toBe('true');

    // Delete: the row goes, the place is unsaved.
    fireEvent.click(screen.getByLabelText('Delete 100 West 20th St from Places'));
    fireEvent.click(screen.getByText('Delete'));
    expect(screen.queryByText('100 West 20th St')).toBeNull();
    expect(screen.getByText('200 West 20th St')).toBeTruthy();
    expect(localStorage.getItem(`cp_saved_${A}`)).toBeNull();
    expect(localStorage.getItem(SAVED_AT_PREFIX + A)).toBeNull();
    expect(calls(AnalyticsEvents.PARCEL_BOOKMARK_REMOVED).at(-1)?.[1]).toMatchObject({ bbl: A, source: 'saved_list' });

    // Deleting the last one shows the empty state.
    fireEvent.click(screen.getByLabelText('Delete 200 West 20th St from Places'));
    fireEvent.click(screen.getByText('Delete'));
    expect(screen.getByText(/Places you save appear here/)).toBeTruthy();
  });

  it("an unsaved building's sheet says Save again", async () => {
    window.history.replaceState(null, '', `/parcel/${A}`);
    render(<App />);
    await waitFor(() => expect(document.querySelector('[data-cp-bookmark]')).toBeTruthy());
    expect(document.querySelector('[data-cp-bookmark]')?.getAttribute('aria-pressed')).toBe('false');
  });

  it('with nothing saved, the control has no count and the list explains how to save', async () => {
    render(<App />);
    const control = screen.getByLabelText('Saved Places');
    expect(control.querySelector('.cp-saved-count')).toBeNull();
    await act(async () => fireEvent.click(control));
    expect(screen.getByText(/Places you save appear here/)).toBeTruthy();
    expect(calls(AnalyticsEvents.SAVED_LIST_OPENED)).toEqual([[AnalyticsEvents.SAVED_LIST_OPENED, { count: 0 }]]);
  });

  it('saving a building records the date, for the order', async () => {
    window.history.replaceState(null, '', `/parcel/${B}`);
    render(<App />);
    await waitFor(() => expect(document.querySelector('[data-cp-bookmark]')).toBeTruthy());
    fireEvent.click(document.querySelector('[data-cp-bookmark]')!);
    expect(localStorage.getItem(SAVED_AT_PREFIX + B)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(localStorage.getItem(SEEN_PREFIX + B)).toBe('2026-01-10');
  });
});
