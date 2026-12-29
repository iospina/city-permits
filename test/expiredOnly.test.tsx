// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 17: parcels with only expired permits open their page with permit
// history; a failed lookup keeps the URL and offers a retry.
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
// The map itself isn't under test (and needs WebGL).
vi.mock('../src/components/MapView', () => ({ default: () => null }));

import ParcelDetailSheet from '../src/components/ParcelDetailSheet';
import App from '../src/App';
import { renderParcelApp } from '../src/entry-server';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { track, AnalyticsEvents } from '../src/services/analytics';
import { buildDescription, buildTitle } from '../api/render-parcel';
import { EXPIRED_ONLY_ROWS } from '../src/test/expiredFixtures';

const P = groupRowsIntoParcels(EXPIRED_ONLY_ROWS)[0];
const calls = (name: string) => vi.mocked(track).mock.calls.filter(([n]) => n === name);
const historyTitles = () =>
  [...document.querySelectorAll('.cp-section')]
    .find((s) => s.textContent?.includes('Permit History'))!
    .querySelectorAll('.cp-permit-title, .cp-permit-card h3, .cp-card-title');

beforeEach(() => vi.mocked(track).mockClear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Expired-only parcel sheet', () => {
  it('groups DOB rows into a parcel with no active permits and history newest first', () => {
    expect(P.bbl).toBe('3029770001');
    expect(P.activePermits).toHaveLength(0);
    expect(P.permitHistory.map((p) => p.workType)).toEqual(['Plumbing', 'Sign', 'General Construction']);
  });

  it('starts with the history, open, with status and dates', () => {
    render(<ParcelDetailSheet parcel={P} source="share_link" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
    expect(screen.queryByText(/No active construction permits/)).toBeNull();
    const history = [...document.querySelectorAll('.cp-section')].find((s) => s.textContent?.includes('Permit History'))!;
    const text = history.textContent!;
    // Open by default, newest first, each with type, status tag, issue and expiry dates.
    expect(text.indexOf('Plumbing')).toBeLessThan(text.indexOf('Sign'));
    expect(text.indexOf('Sign')).toBeLessThan(text.indexOf('General Construction'));
    expect(text).toContain('Expired');
    expect(text).toContain('Signed-off');
    expect(text).toContain('Mar 10, 2025');
    expect(text).toContain('Mar 10, 2026');
  });

  it('offers Full report with src, bbl and address, and counts one impression', () => {
    render(<ParcelDetailSheet parcel={P} source="share_link" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent?.includes('Full report'))!;
    const url = new URL(link.href);
    expect(url.searchParams.get('src')).toBe('citypermits');
    expect(url.searchParams.get('bbl')).toBe('3029770001');
    expect(url.searchParams.get('address')).toMatch(/Stewart/);
    expect(calls(AnalyticsEvents.REPORT_CTA_SHOWN)).toHaveLength(1);
    expect(calls(AnalyticsEvents.REPORT_CTA_SHOWN)[0][1]).toMatchObject({ bbl: '3029770001' });
  });

  it('parcel_detail_viewed says expired_only here and active elsewhere', () => {
    const { rerender } = render(<ParcelDetailSheet parcel={P} source="share_link" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
    expect(calls(AnalyticsEvents.PARCEL_DETAIL_VIEWED)[0][1]).toMatchObject({ bbl: '3029770001', parcel_state: 'expired_only' });
    const active = groupRowsIntoParcels([{ ...EXPIRED_ONLY_ROWS[0], bbl: '3010180080', expired_date: '2099-01-01T00:00:00.000' }])[0];
    rerender(<ParcelDetailSheet parcel={active} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
    expect(calls(AnalyticsEvents.PARCEL_DETAIL_VIEWED).at(-1)![1]).toMatchObject({ bbl: '3010180080', parcel_state: 'active' });
  });
});

describe('Server render of an expired-only parcel', () => {
  it('names the address, says what it had, and puts the history in the HTML', () => {
    expect(buildTitle(P)).toBe('140 Stewart Ave, Brooklyn · Past permits, latest for plumbing | City Permits');
    expect(buildDescription(P)).toMatch(/^The last DOB permit here, for plumbing work, expired Mar 10, 2026\.$/);
    const html = renderParcelApp(P);
    expect(html).toContain('Permit History');
    expect(html).toContain('Plumbing');
    expect(html).toContain('General Construction');
    expect(html).toContain('Full report');
  });
});

describe('Cold start on /parcel/{bbl}', () => {
  function stubFetch(impl: (url: string) => Response | Promise<Response>) {
    vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL) => Promise.resolve(impl(String(u)))));
  }

  it('opens the expired-only parcel and keeps its URL', async () => {
    window.history.replaceState(null, '', '/parcel/3029770001');
    stubFetch((u) =>
      u.includes('/api/parcels/3029770001')
        ? new Response(JSON.stringify(EXPIRED_ONLY_ROWS), { status: 200 })
        : new Response('[]', { status: 200 }),
    );
    render(<App />);
    // 3029770001 is the Brooklyn Mirage venue alias, so the sheet uses its name.
    await waitFor(() => expect(screen.getByText('Permit History')).toBeTruthy());
    expect(document.querySelector('.cp-sheet-address')?.textContent).toMatch(/Brooklyn Mirage/);
    expect(window.location.pathname).toBe('/parcel/3029770001');
  });

  it('when the lookup fails: stays on the URL, shows the address and a retry, never redirects', async () => {
    window.history.replaceState(null, '', '/parcel/3029770001');
    let fail = true;
    stubFetch((u) => {
      if (u.includes('/api/parcels/3029770001'))
        return fail
          ? new Response('{"error":"Permit history lookup failed"}', { status: 503 })
          : new Response(JSON.stringify(EXPIRED_ONLY_ROWS), { status: 200 });
      if (u.includes('64uk-42ks')) return new Response(JSON.stringify([{ address: '140 STEWART AVENUE' }]), { status: 200 });
      return new Response('[]', { status: 200 });
    });
    render(<App />);
    await waitFor(() => expect(document.querySelector('.cp-sheet')?.textContent).toMatch(/permit history couldn't be loaded/));
    await waitFor(() => expect(document.querySelector('.cp-sheet-address')?.textContent).toBe('140 Stewart Ave'));
    expect(window.location.pathname).toBe('/parcel/3029770001');

    fail = false;
    await act(async () => {
      fireEvent.click(screen.getByText('Try again'));
    });
    await waitFor(() => expect(screen.getByText('Permit History')).toBeTruthy());
    expect(window.location.pathname).toBe('/parcel/3029770001');
  });

  // Story 35, for links.
  const BECK = { address: '880 BECK STREET', latitude: '40.8187884', longitude: '-73.8957826' };
  const beck = (lots: () => Response, permits = () => new Response('[]', { status: 200 })) => {
    window.history.replaceState(null, '', '/parcel/2027110042?src=x');
    stubFetch((u) =>
      u.includes('64uk-42ks') ? lots() : u.includes('/api/parcels/2027110042') ? permits() : new Response('[]', { status: 200 }),
    );
    render(<App />);
  };
  const oneLot = () => new Response(JSON.stringify([BECK]), { status: 200 });

  it('a real lot with no permits says so on its own URL; closing goes to the map, and Back returns', async () => {
    beck(oneLot);
    await waitFor(() => expect(document.querySelector('.cp-sheet')?.textContent).toContain('No construction permits found here'));
    expect(document.querySelector('.cp-sheet-address')!.textContent).toBe('880 Beck St');
    expect(document.querySelector('.cp-sheet-context')!.textContent).toBe('Bronx');
    expect(window.location.pathname + window.location.search).toBe('/parcel/2027110042?src=x');
    // Not a search, and not a building viewed.
    expect(calls(AnalyticsEvents.SEARCH_NO_PERMITS)).toEqual([]);
    expect(calls(AnalyticsEvents.PARCEL_DETAIL_VIEWED)).toEqual([]);

    fireEvent.click(document.querySelector('[data-cp-close]')!);
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(document.querySelector('.cp-sheet')).toBeNull();

    act(() => window.history.back());
    await waitFor(() => expect(document.querySelector('.cp-sheet-address')?.textContent).toBe('880 Beck St'));
    expect(window.location.pathname).toBe('/parcel/2027110042');
  });

  it('a lot with no address goes by its block and lot', async () => {
    beck(() => new Response(JSON.stringify([{ ...BECK, address: undefined }]), { status: 200 }));
    await waitFor(() => expect(document.querySelector('.cp-sheet-address')?.textContent).toBe('Block 2711, Lot 42, Bronx'));
  });

  it("lands on the map, as before, when the city's lots can't be asked", async () => {
    beck(() => new Response('', { status: 500 }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(document.querySelector('.cp-sheet')).toBeNull();
  });

  it("permits that couldn't be loaded, then turn out to be none", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let ok = false;
    beck(oneLot, () => new Response('[]', { status: ok ? 200 : 503 }));
    await waitFor(() => expect(document.querySelector('.cp-sheet')?.textContent).toContain("couldn't be loaded"));
    expect(document.querySelector('.cp-sheet')!.textContent).not.toContain('No construction');
    ok = true;
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(document.querySelector('.cp-sheet')?.textContent).toContain('No construction permits found here'));
    expect(window.location.pathname).toBe('/parcel/2027110042');
  });

  it("a BBL the city doesn't have still lands on the map", async () => {
    window.history.replaceState(null, '', '/parcel/3000000001');
    stubFetch(() => new Response('[]', { status: 200 }));
    render(<App />);
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(document.querySelector('.cp-sheet')).toBeNull();
  });
});
