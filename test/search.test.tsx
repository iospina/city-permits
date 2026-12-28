// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 34: search finds only New York City addresses.
// GeoSearch's answers below are cut down from real ones, December 28, 2026.
// ---------------------------------------------------------------------------

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import { toSuggestions } from '../src/services/geosearch';
import { isHouseNumberQuery } from '../src/services/internalSearch';
import { NO_RESULTS, SEARCH_DOWN } from '../src/hooks/useSearch';
import { track, AnalyticsEvents } from '../src/services/analytics';

const feature = (address: string, neighbourhood: string, borough: string, bbl?: string) => {
  const m = address.match(/^(\d[\d-]*(?: 1\/2)?) (.+)$/);
  return {
    geometry: { coordinates: [-73.92759, 40.76471] as [number, number] },
    properties: { name: address, housenumber: m?.[1], street: m?.[2] ?? address, neighbourhood, borough, addendum: { pad: { bbl } } },
  };
};
const CRESCENT = [
  feature('31-48 CRESCENT STREET', 'Astoria', 'Queens', '4005680043'),
  feature('31-48 GARAGE CRESCENT STREET', 'Astoria', 'Queens', '4005680043'),
];
const names = (features: ReturnType<typeof feature>[], q: string) => toSuggestions(features, q).map((s) => s.placeName);

describe('cleaning up GeoSearch', () => {
  it('one suggestion per building, written like the app, with its lot', () => {
    expect(toSuggestions(CRESCENT, '31-48 cres')).toEqual([
      { id: 'bbl:4005680043', bbl: '4005680043', placeName: '31-48 Crescent St, Astoria, Queens', text: '31-48 Crescent St', center: [-73.92759, 40.76471] },
    ]);
  });

  it('the same address in two boroughs is two suggestions, before other streets', () => {
    expect(names([
      feature('100 EAST BROADWAY', 'Chinatown', 'Manhattan', '1002827503'),
      feature("100 B'WAY", 'Financial District', 'Manhattan', '1000460003'),
      feature('100 BROADWAY', 'Williamsburg', 'Brooklyn', '3021310001'),
      feature('100 BROADWAY', 'Financial District', 'Manhattan', '1000460003'),
    ], '100 Broadway')).toEqual([
      '100 Broadway, Financial District, Manhattan',
      '100 Broadway, Williamsburg, Brooklyn',
      '100 East Broadway, Chinatown, Manhattan',
    ]);
  });

  it('streets that start with what was typed go first', () => {
    expect(names([
      feature('270 EASTERN PARKWAY', 'Crown Heights', 'Brooklyn', '3011850021'),
      feature('270 PARKSIDE AVENUE', 'Flatbush', 'Brooklyn', '3050000001'),
      feature('270 PARK AVENUE', 'Midtown East', 'Manhattan', '1012830021'),
    ], '270 Park')).toEqual([
      '270 Park Ave, Midtown East, Manhattan',
      '270 Parkside Ave, Flatbush, Brooklyn',
      '270 Eastern Pkwy, Crown Heights, Brooklyn',
    ]);
  });

  it('leaves out other house numbers, named buildings and places with no lot', () => {
    expect(names([
      feature('169 1/2 MAINE STREET', 'Charleston', 'Staten Island', '5000000001'),
      feature('MAIN LIBRARY', 'DUMBO', 'Brooklyn', '3000000002'),
      feature('1 MAIN STREET', 'DUMBO', 'Brooklyn', undefined),
      feature('1 MAIN STREET', 'DUMBO', 'Brooklyn', '3000277501'),
    ], '1 Main')).toEqual(['1 Main St, DUMBO, Brooklyn']);
  });

  it('takes the number with or without its hyphen, and a street named by number', () => {
    const jamaica = [feature('166-12 JAMAICA AVENUE', 'Jamaica', 'Queens', '4101560006')];
    for (const q of ['166-12 Jamaica', '16612 jamaica', '166 12 jamaica']) expect(names(jamaica, q)).toHaveLength(1);
    expect(names([feature('100 WEST 42 STREET', 'Midtown', 'Manhattan', '1009940001')], '100 w 42')).toEqual([
      '100 West 42nd St, Midtown, Manhattan',
    ]);
    expect(names([feature('1470 5 AVENUE', 'Harlem', 'Manhattan', '1016000001')], '5 av')).toHaveLength(1);
  });

  // Story 35. GeoSearch lists this lot under both names, in either order.
  it('a building with several names goes by the one closest to what was typed', () => {
    const main = feature('1 MAIN STREET', 'Roosevelt Island', 'Manhattan', '1013730020');
    const north = feature('1 MAIN STREET NORTH', 'Roosevelt Island', 'Manhattan', '1013730020');
    for (const both of [[main, north], [north, main]]) {
      for (const q of ['1 Main', '1 Main St', '1 main street', '1 Main St, Roosevelt Island'])
        expect(names(both, q)).toEqual(['1 Main St, Roosevelt Island, Manhattan']);
      for (const q of ['1 Main St N', '1 Main Street North'])
        expect(names(both, q)).toEqual(['1 Main St North, Roosevelt Island, Manhattan']);
    }
    expect(names([feature('100 WEST 42 STREET', 'Midtown', 'Manhattan', '1009940001'), feature('100 WEST 420 STREET', 'X', 'Manhattan', '1009940002')], '100 w 42nd')[0]).toMatch('42nd');
  });

  it('a number alone goes to our own permits', () => {
    expect(['75', '31-48', '31-'].every(isHouseNumberQuery)).toBe(true);
    expect(['31-48 c', 'Hoboken', ''].some(isHouseNumberQuery)).toBe(false);
  });
});

describe('in the app', () => {
  const ROW = {
    borough: 'QUEENS', bbl: '4005680043', bin: '1', house_no: '31-48', street_name: 'CRESCENT STREET', nta: 'Astoria', community_board: '401',
    council_district: '26', census_tract: '1', job_filing_number: 'Q1-I1', work_permit: 'Q1-I1-PL', tracking_number: 'T1', sequence_number: '1',
    permit_status: 'Permit Issued', filing_reason: 'Initial Permit', work_type: 'Plumbing', job_description: 'x',
    issued_date: '2026-01-10T00:00:00.000', expired_date: '2030-01-10T00:00:00.000', latitude: '40.76', longitude: '-73.92',
  };
  let geo: (text: string) => Response | Promise<Response>;
  const urls: string[] = [];
  const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status });

  beforeEach(() => {
    urls.length = 0;
    vi.mocked(track).mockClear();
    window.history.replaceState(null, '', '/');
    geo = () => json({ features: CRESCENT });
    vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL) => {
      const url = String(u);
      urls.push(url);
      if (url.includes('geosearch')) return Promise.resolve(geo(new URL(url).searchParams.get('text')!));
      return Promise.resolve(json(url.includes('/api/parcels/4005680043') ? [ROW] : []));
    }));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });
  const type = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } });
  const announced = () => document.querySelector('.cp-search-container [role=status]')!.textContent;

  it('choosing a suggestion opens its lot, counted as a search', async () => {
    render(<App />);
    type('31-48 Crescent');
    fireEvent.click(await screen.findByRole('option'));
    await waitFor(() => expect(document.querySelector('.cp-sheet-address')?.textContent).toBe('31-48 Crescent St'));
    expect(window.location.pathname).toBe('/parcel/4005680043');
    const props = (n: string) => vi.mocked(track).mock.calls.find(([e]) => e === n)?.[1];
    expect(props(AnalyticsEvents.SEARCH_RESULT_SELECTED)).toEqual({ placeName: '31-48 Crescent St, Astoria, Queens' });
    expect(props(AnalyticsEvents.PARCEL_DETAIL_VIEWED)).toMatchObject({ entry_source: 'search' });
    expect(urls.some((u) => u.includes('mapbox') || u.includes('/reverse'))).toBe(false);
  });

  describe('an address with no permits (story 35)', () => {
    const MAIN = [
      feature('1 MAIN STREET NORTH', 'Roosevelt Island', 'Manhattan', '1013730020'),
      feature('1 MAIN STREET', 'Roosevelt Island', 'Manhattan', '1013730020'),
    ];
    const events = (n: string) => vi.mocked(track).mock.calls.filter(([e]) => e === n);
    const live = () => document.querySelector('.cp-app > [role=status]')!.textContent;
    /** What our own server answers for the lot. */
    let lot: () => Response;
    beforeEach(() => {
      geo = () => json({ features: MAIN });
      const other = fetch;
      vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL) =>
        String(u).includes('/api/parcels/1013730020') ? Promise.resolve(lot()) : other(u)));
    });
    const choose = async () => {
      render(<App />);
      const field = screen.getByRole('combobox');
      field.focus();
      type('1 Main St');
      fireEvent.click(await screen.findByRole('option'));
      await waitFor(() => expect(document.querySelector('.cp-sheet')).toBeTruthy());
      return document.querySelector('.cp-sheet')!;
    };

    it('says it in the building panel, without a page of its own', async () => {
      lot = () => json([]);
      const sheet = await choose();
      expect(sheet.querySelector('h1')!.textContent).toBe('1 Main St');
      expect(sheet.querySelector('.cp-sheet-context')!.textContent).toBe('Roosevelt Island, Manhattan');
      expect(sheet.textContent).toContain('No construction permits found here');
      expect(sheet.textContent).toContain("City Permits shows permits from DOB NOW, the city's current system. Older ones may not appear.");
      expect(sheet.querySelectorAll('button')).toHaveLength(1); // close
      expect(live()).toBe('No construction permits found here');
      expect(window.location.pathname).toBe('/');
      expect(events(AnalyticsEvents.SEARCH_NO_PERMITS)).toEqual([['search_no_permits', { bbl: '1013730020' }]]);
      expect(events(AnalyticsEvents.PARCEL_DETAIL_VIEWED)).toEqual([]);

      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      await waitFor(() => expect(document.querySelector('.cp-sheet')).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('combobox')));
      expect(live()).toBe('');
    });

    it("says the permits couldn't be loaded, never that there are none; trying again finds out", async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      lot = () => json({ error: 'x' }, 503);
      const sheet = await choose();
      expect(sheet.textContent).toContain("couldn't be loaded");
      expect(document.body.textContent).not.toContain('No construction permits');
      expect(window.location.pathname).toBe('/');
      expect(events(AnalyticsEvents.SEARCH_NO_PERMITS)).toEqual([]);

      lot = () => json([]);
      fireEvent.click(screen.getByText('Try again'));
      await waitFor(() => expect(live()).toBe('No construction permits found here'));
      expect(events(AnalyticsEvents.SEARCH_NO_PERMITS)).toHaveLength(1);
    });

    it('a building that does have permits opens after trying again', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      lot = () => json({ error: 'x' }, 500);
      await choose();
      lot = () => json([{ ...ROW, bbl: '1013730020', borough: 'MANHATTAN' }]);
      fireEvent.click(screen.getByText('Try again'));
      await waitFor(() => expect(window.location.pathname).toBe('/parcel/1013730020'));
      expect(live()).toBe('');
    });
  });

  it('says so when nothing in the city matches; Escape hides it', async () => {
    geo = () => json({ features: [] });
    render(<App />);
    type('Hoboken');
    await waitFor(() => expect(announced()).toBe(NO_RESULTS));
    expect(document.querySelector('.cp-search-notice')!.textContent).toBe(NO_RESULTS);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(document.querySelector('.cp-search-notice')).toBeNull();
  });

  it('says search is down, not that the address does not exist', async () => {
    render(<App />);
    for (const broken of [() => json({}, 503), () => Promise.reject(new Error('offline')), () => json({ error: 'x' })]) {
      geo = broken;
      type(`31-48 Crescent${urls.length}`);
      await waitFor(() => expect(announced()).toBe(SEARCH_DOWN));
      type('');
      await waitFor(() => expect(announced()).toBe(''));
    }
  });

  it('a service that never answers counts as down', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL, init?: RequestInit) =>
        String(u).includes('geosearch')
          ? new Promise((_, no) => init!.signal!.addEventListener('abort', () => no(new Error('aborted'))))
          : Promise.resolve(json([]))));
      render(<App />);
      type('31-48 Crescent');
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(announced()).toBe('');
      await act(() => vi.advanceTimersByTimeAsync(400));
      expect(announced()).toBe(SEARCH_DOWN);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a late answer to an older query is dropped', async () => {
    let late!: (r: Response) => void;
    geo = (text) => (text === 'Hoboken' ? new Promise((r) => (late = r)) : json({ features: CRESCENT }));
    render(<App />);
    type('Hoboken');
    await waitFor(() => expect(late).toBeTruthy());
    type('31-48 Crescent');
    await screen.findByRole('option');
    await act(async () => late(json({ features: [] })));
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(announced()).toBe('1 result');
  });

  it('Brooklyn Mirage still finds its building, with or without the service', async () => {
    geo = () => json({}, 503);
    render(<App />);
    type('Brooklyn Mirage');
    expect((await screen.findByRole('option')).textContent).toContain('140 Stewart Ave');
  });
});
