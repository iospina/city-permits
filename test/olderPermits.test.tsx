// @vitest-environment jsdom
// Story 23: the table holds 2 years; the sheet still shows older permits,
// read from DOB after it opens, and keeps the 2 years if DOB fails.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgres://u:p@localhost/db';
});
vi.mock('../src/services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});

import ParcelDetailSheet from '../src/components/ParcelDetailSheet';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { needsOlderPermits, olderPermitsFrom } from '../src/hooks/useOlderPermits';
import { mergeRenewals } from '../src/services/projects';

const day = (yearsAgo: number, monthsAgo = 0) => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - yearsAgo, d.getMonth() - monthsAgo);
  return `${d.toISOString().slice(0, 10)}T00:00:00.000`;
};
const row = (id: string, workType: string, issued: string, expires: string, status = 'Permit Issued') => ({
  bbl: '1000070035', house_no: '54', street_name: 'PEARL STREET', borough: 'MANHATTAN',
  latitude: '40.7036', longitude: '-74.0113', permit_status: status, work_type: workType,
  work_permit: id, tracking_number: `T-${id}`, issued_date: issued, expired_date: expires,
  job_description: '', filing_reason: 'Initial Permit',
});

// Past permits in the 2-year window: what the table returns.
const recentRows = [row('B1', 'Mechanical Systems', day(1), day(0, 2)), row('B2', 'Plumbing', day(1, 6), day(1), 'Signed-off')];
// Older than the window: what ?older=1 returns (B2 repeated, to check dedupe).
const olderRows = [row('A1', 'Structural', day(5), day(4)), recentRows[1]];

const sheet = (rows: object[]) => {
  const parcel = groupRowsIntoParcels(rows as never)[0];
  render(<ParcelDetailSheet parcel={parcel} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
  return parcel;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('older permits under the table history (story 23)', () => {
  it('asks for them when the parcel came from the table, not when DOB already gave the whole history', () => {
    const recent = groupRowsIntoParcels(recentRows as never)[0];
    const dobOnly = groupRowsIntoParcels([row('A1', 'Structural', day(5), day(4))] as never)[0];
    expect(needsOlderPermits(recent)).toBe(true);
    expect(needsOlderPermits(dobOnly)).toBe(false);
    expect(needsOlderPermits({ ...recent, summaryOnly: true })).toBe(false);
  });

  it('a row already on the sheet merges with it', () => {
    const recent = groupRowsIntoParcels(recentRows as never)[0];
    const all = mergeRenewals([...recent.activePermits, ...recent.permitHistory, ...olderPermitsFrom(olderRows as never)]);
    expect(all.filter((p) => p.workPermit === 'B2')).toHaveLength(1);
    expect(all.some((p) => p.workPermit === 'A1')).toBe(true);
  });

  it('shows the table’s 2 years first, then the older permits', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(olderRows), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    sheet(recentRows);
    expect(fetchMock).toHaveBeenCalledWith('/api/parcels/1000070035?older=1');
    await waitFor(() => expect(screen.getAllByText(/Structural|Mechanical Systems|Plumbing/).map((e) => e.textContent)).toEqual([
      'Mechanical Systems', 'Plumbing', 'Structural',
    ]));
  });

  it('keeps the 2 years when DOB fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    sheet(recentRows);
    await waitFor(() => expect(screen.getAllByText(/Mechanical Systems|Plumbing/).length).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText('Structural')).toBeNull();
  });
});
