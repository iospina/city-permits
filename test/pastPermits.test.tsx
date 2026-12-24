// @vitest-environment jsdom
// Story 30: past permits inside their project, on real DOB permits and
// filings (Dec 22, 2026).
import { cleanup, fireEvent, render } from '@testing-library/react';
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
import { attachFilings, collapseFilings } from '../lib/jobFilings';
import { renderParcelApp } from '../src/entry-server';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { mergeRenewals, pastDates, permitName, permitSignOff, permitsState } from '../src/services/projects';
import { track, AnalyticsEvents } from '../src/services/analytics';
import type { Parcel, Permit } from '../src/types';

function parcelOf(bbl: string): Parcel {
  const { permits, filings } = JSON.parse(readFileSync(resolve(process.cwd(), `src/test/past/${bbl}.json`), 'utf8'));
  return groupRowsIntoParcels(attachFilings(permits, collapseFilings(filings)))[0];
}
const sheet = (parcel: Parcel) =>
  render(<ParcelDetailSheet parcel={parcel} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
const text = (el: ParentNode, sel: string) => el.querySelector(sel)?.textContent ?? null;
const section = (name: string) =>
  [...document.querySelectorAll('.cp-section')].find((s) => text(s, '.cp-section-title')?.startsWith(name));
const cards = (name: string) => [...(section(name)?.querySelectorAll('.cp-project-card') ?? [])];
const pastRows = (el: ParentNode) => [...el.querySelectorAll('.cp-permit-card--past')];
const events = (name: string) => vi.mocked(track).mock.calls.filter(([n]) => n === name).map(([, props]) => props);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T17:00:00Z') });
  vi.mocked(track).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('4005680043: every past permit belongs to an active project', () => {
  it('renewals are part of their permit: 4 past permits in the building, none in the shed or the fence', () => {
    sheet(parcelOf('4005680043'));
    const built = cards("What's Being Built Here");
    expect(built.map((c) => [text(c, '.cp-project-title'), text(c, '.cp-project-count'), text(c, '.cp-past-title')])).toEqual([
      ['New Building', '3 Active Permits', '4 Past Permits'],
      ['Sidewalk Shed', '1 Active Permit', null],
      ['Construction Fence', '1 Active Permit', null],
    ]);
    expect(built[0].querySelector<HTMLElement>('.cp-past-list')!.hidden).toBe(true);
    expect(built[0].lastElementChild!.className).toBe('cp-past');
  });

  it('a renewed permit has its latest dates, when it was first issued and how many times it was renewed', () => {
    sheet(parcelOf('4005680043'));
    const fields = (c: Element) =>
      Object.fromEntries([...c.querySelectorAll('.cp-permit-field')].map((f) => [text(f, '.cp-permit-label'), text(f, '.cp-permit-value')]));
    const [, shed, fence] = cards("What's Being Built Here");
    expect(fields(shed)).toMatchObject({ Issued: 'Dec 30, 2025', Expires: 'Dec 30, 2026', 'First Issued': 'Dec 20, 2023', Renewed: '2 times' });
    // Two of its renewals aren't in DOB's data; the sequence number counts them.
    expect(fields(fence)).toMatchObject({ Expires: 'Feb 13, 2027', 'First Issued': 'Jun 8, 2022', Renewed: '6 times' });
  });

  it('no Permit History, and the totals count only active permits', () => {
    sheet(parcelOf('4005680043'));
    expect(section('Permit History')).toBeUndefined();
    expect(text(document, '.cp-section-totals')).toBe('3 projects · 5 active permits');
  });

  it('opening the line lists them newest first and fires past_permits_expanded once', () => {
    sheet(parcelOf('4005680043'));
    const [building] = cards("What's Being Built Here");
    fireEvent.click(building.querySelector('.cp-past .cp-permits-header button')!);
    expect(building.querySelector<HTMLElement>('.cp-past-list')!.hidden).toBe(false);
    expect(pastRows(building).map((r) => text(r, '.cp-permit-title'))).toEqual([
      'Structural Sep 2023 to Dec 2023',
      'Foundation Issued Jul 2023 · Signed off',
      'Support of Excavation Issued May 2023 · Signed off',
      // Its latest period, not since it was first issued.
      'Foundation May 2023 to Dec 2023',
    ]);
    expect(events(AnalyticsEvents.PAST_PERMITS_EXPANDED)).toEqual([
      { bbl: '4005680043', job_type: 'New Building', past_count: 4 },
    ]);
  });

  it('a past permit opens to everything, with its date labelled Expired', () => {
    sheet(parcelOf('4005680043'));
    const row = pastRows(cards("What's Being Built Here")[0])[0];
    fireEvent.click(row.querySelector('button')!);
    for (const label of ['Work Status', 'Issued', 'Expired', 'Work Permit']) {
      expect(row.textContent).toContain(label);
    }
    expect(row.querySelector('.cp-permit-value--expired')).not.toBeNull();
  });

  it('past permits of the type the title says show only their dates, and tell screen readers the type', () => {
    const p = parcelOf('4005680043');
    const shed = p.activePermits.find((x) => x.workType === 'Sidewalk Shed')!;
    const old = (n: number) => ({
      ...shed, workPermit: `OLD-${n}`, isActive: false, issuedDate: `202${n}-12-20T00:00:00.000`, expiredDate: `202${n + 1}-12-20T00:00:00.000`,
    });
    sheet({ ...p, permitHistory: [old(4), old(3)] });
    const card = cards("What's Being Built Here").find((c) => text(c, '.cp-project-title') === 'Sidewalk Shed')!;
    expect([...card.children].slice(-2).map((e) => e.className)).toEqual(['cp-project-body', 'cp-past']);
    const seen = (r: Element) => {
      const title = r.querySelector('.cp-permit-title')!.cloneNode(true) as Element;
      title.querySelector('.cp-sr-only')?.remove();
      return title.textContent;
    };
    expect(pastRows(card).map(seen)).toEqual(['Dec 2024 to Dec 2025', 'Dec 2023 to Dec 2024']);
    expect(pastRows(card).map((r) => text(r, '.cp-sr-only'))).toEqual(['Sidewalk Shed: ', 'Sidewalk Shed: ']);
  });

  it('past permits are in the server HTML', () => {
    const html = renderParcelApp(parcelOf('4005680043'));
    expect(html).toContain('4 Past Permits');
    expect(html).toContain('Sep 2023 to Dec 2023');
  });
});

describe('Permit History keeps finished projects', () => {
  it('1016330013: two sheds, two permits, not 13', () => {
    const p = parcelOf('1016330013');
    sheet(p);
    const [shed] = cards("What's Being Built Here");
    expect(text(shed, '.cp-project-count')).toBe('1 Active Permit');
    expect(pastRows(shed)).toHaveLength(0);
    expect(shed.textContent).toContain('Renewed6 times');
    const finished = cards('Permit History');
    expect(finished).toHaveLength(1);
    expect(text(finished[0], '.cp-project-count')).toBe('1 Past Permit');
    expect(text(finished[0], '.cp-project-stage')).toMatch(/ · Permit signed off$/);
    expect(finished[0].textContent).toContain('Renewed5 times');
    expect(finished[0].querySelector<HTMLElement>('.cp-project-body')!.hidden).toBe(true);

    fireEvent.click(section('Permit History')!.querySelector('.cp-section-header')!);
    expect(events(AnalyticsEvents.PERMIT_HISTORY_EXPANDED)).toEqual([{ parcelId: '1016330013' }]);
    fireEvent.click(finished[0].querySelector('.cp-permits-header button')!);
    expect(events(AnalyticsEvents.PAST_PERMITS_EXPANDED)).toEqual([
      { bbl: '1016330013', job_type: 'Alteration', past_count: 1 },
    ]);
    expect(events(AnalyticsEvents.ACTIVE_PERMITS_EXPANDED)).toEqual([]);
  });

  it('1011110001: no permit lost or repeated, finished projects by most recent permit', () => {
    const p = parcelOf('1011110001');
    sheet(p);
    const inside = cards("What's Being Built Here").flatMap(pastRows).length;
    const counts = cards('Permit History').map((c) => Number(/^\d+/.exec(text(c, '.cp-project-count')!)![0]));
    expect(inside + counts.reduce((a, b) => a + b, 0)).toBe(p.permitHistory.length);

    const newest = new Map<string, string>();
    for (const x of p.permitHistory) {
      const job = x.jobFilingNumber.split('-')[0];
      if (x.issuedDate > (newest.get(job) ?? '')) newest.set(job, x.issuedDate);
    }
    const active = new Set(p.activePermits.map((x) => x.jobFilingNumber.split('-')[0]));
    expect(cards('Permit History').length).toBe([...newest.keys()].filter((j) => !active.has(j)).length);
  });

  it('5012200015: past permits with no public filing go last, under Other Permits', () => {
    sheet(parcelOf('5012200015'));
    const last = cards('Permit History').at(-1)!;
    expect(text(last, '.cp-project-title')).toBe('Other Permits');
    expect(text(last, '.cp-project-description')).toBe("Their project filing isn't in DOB's public data.");
    expect(last.querySelector('.cp-project-icon')).toBeNull();
    fireEvent.click(last.querySelector('.cp-permits-header button')!);
    expect(events(AnalyticsEvents.PAST_PERMITS_EXPANDED)).toEqual([
      { bbl: '5012200015', job_type: null, past_count: pastRows(last).length },
    ]);
  });
});

describe('3029770001: only past permits', () => {
  it('Permit History is open with its project as a closed card; no totals, no card event', () => {
    sheet(parcelOf('3029770001'));
    expect(section("What's Being Built Here")).toBeUndefined();
    expect(section('Permit History')!.querySelector<HTMLElement>('.cp-section-body')!.hidden).toBe(false);
    const [card] = cards('Permit History');
    expect(text(card, '.cp-project-title')).toMatch(/^Demolition/);
    expect(text(card, '.cp-project-count')).toBe('1 Past Permit');
    expect(card.querySelector<HTMLElement>('.cp-project-body')!.hidden).toBe(true);
    // The only one: one tap from its heading to its details.
    expect(text(pastRows(card)[0], '.cp-permit-title')).toBe('Full Demolition');
    expect(pastRows(card)[0].querySelector('.cp-permit-chevron')).toBeNull();
    fireEvent.click(card.querySelector('.cp-permits-header button')!);
    expect(events(AnalyticsEvents.PAST_PERMITS_EXPANDED)).toHaveLength(1);
    expect(events(AnalyticsEvents.PERMIT_DETAILS_EXPANDED)).toEqual([
      expect.objectContaining({ bbl: '3029770001', permit_state: 'past', opened_from: 'heading' }),
    ]);
    expect(text(document, '.cp-section-totals')).toBeNull();
    expect(events(AnalyticsEvents.PROJECT_CARD_SHOWN)).toEqual([]);
  });

  it('its permits, details included, are in the server HTML', () => {
    const html = renderParcelApp(parcelOf('3029770001'));
    expect(html).toContain('Permit History');
    expect(html).toContain('Work Permit');
  });
});

describe('sign-off date', () => {
  const field = (label: string) =>
    [...document.querySelectorAll('.cp-permit-field')].find((f) => text(f, '.cp-permit-label') === label)?.querySelector('.cp-permit-value')
      ?.textContent;

  it('is in the permit’s card, not in the project', () => {
    sheet(parcelOf('3029770001'));
    const [card] = cards('Permit History');
    expect(text(card, '.cp-project-stage')).toBe('Approved Jan 2026 · Permit signed off');
    expect(field('Signed Off')).toMatch(/^Apr \d+, 2026$/);
  });

  it('where a project’s permits stand', () => {
    const p = (permitStatus: string, isActive = false) => ({ permitStatus, isActive }) as Permit;
    const [signed, expired, active] = [p('Signed-off'), p('Permit Issued'), p('Permit Issued', true)];
    expect(permitsState([active])).toBe('Permit active');
    expect(permitsState([active, active, expired])).toBe('Permits active');
    expect(permitsState([signed])).toBe('Permit signed off');
    expect(permitsState([signed, signed])).toBe('All permits signed off');
    expect(permitsState([expired])).toBe('Permit expired, not signed off');
    expect(permitsState([expired, expired])).toBe('Permits expired, not signed off');
    expect(permitsState([signed, expired])).toBe('Some permits not signed off');
  });

  it('only for permits of the filing it belongs to, once signed off', () => {
    const p = { permitStatus: 'Signed-off', jobFilingNumber: 'B1-I1' } as Permit;
    expect(permitSignOff(p, '2026-04-02')).toBe('2026-04-02');
    expect(permitSignOff({ ...p, jobFilingNumber: 'B1-S1' }, '2026-04-02')).toBe('');
    expect(permitSignOff({ ...p, permitStatus: 'Permit Issued' }, '2026-04-02')).toBe('');
  });
});

it('dates of a past permit', () => {
  const d = (o: Partial<Permit>) =>
    pastDates({ permitStatus: 'Permit Issued', issuedDate: '2023-09-08', expiredDate: '2023-12-18', ...o } as Permit).join(' · ');
  expect(d({})).toBe('Sep 2023 to Dec 2023');
  expect(d({ permitStatus: 'Signed-off' })).toBe('Issued Sep 2023 · Signed off');
  expect(d({ expiredDate: '2023-09-30' })).toBe('Issued Sep 2023');
  expect(d({ issuedDate: '' })).toBe('Expired Dec 2023');
  expect(d({ issuedDate: '', permitStatus: 'Signed-off' })).toBe('Signed off');
});

describe('renewals (story 32)', () => {
  const p = (sequenceNumber: number, issuedDate: string, o: Partial<Permit> = {}) =>
    ({ workPermit: 'M1-I1-SH', workType: 'Sidewalk Shed', sequenceNumber, issuedDate, expiredDate: '', permitStatus: 'Permit Issued', isActive: false, ...o }) as Permit;

  it('DOB lists every kind of work of a filing under each of its permits: the number says which is which', () => {
    const rows = ['PL', 'EW-SP'].flatMap((end) =>
      ['Plumbing', 'Sprinklers'].map((workType) => p(1, '2024-08-09', { workPermit: `M1-I1-${end}`, workType })),
    );
    expect(mergeRenewals(rows).map(permitName)).toEqual(['Plumbing', 'Sprinklers']);
  });

  it('one permit for several kinds of work names them all', () => {
    const rows = ['Mechanical Systems', 'Structural', 'General Construction'].map((workType) => p(1, '2024-08-09', { workPermit: 'B1-I1-GC-CX', workType }));
    const all = mergeRenewals(rows);
    expect(all.map(permitName)).toEqual(['General Construction, Mechanical Systems and Structural']);
    expect(mergeRenewals(all).map(permitName)).toEqual(all.map(permitName));
  });

  it('active if any period is, with that period’s dates', () => {
    const [m] = mergeRenewals([p(3, '2026-02-25'), p(2, '2026-01-30', { isActive: true })]);
    expect(m).toMatchObject({ isActive: true, issuedDate: '2026-01-30', renewals: 2 });
  });

  it('first issued is unknown until the first period loads; running it again with older rows adds it', () => {
    const recent = mergeRenewals([p(7, '2026-10-13', { isActive: true }), p(6, '2026-07-15')]);
    expect(recent).toHaveLength(1);
    expect(recent[0].firstIssued).toBeUndefined();
    const older = mergeRenewals([p(2, '2023-05-25'), p(1, '2023-05-04')]);
    const all = mergeRenewals([...recent, ...older]);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ issuedDate: '2026-10-13', isActive: true, renewals: 6, firstIssued: '2023-05-04' });
  });
});
