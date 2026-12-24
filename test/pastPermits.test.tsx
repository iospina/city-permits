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
import { groupPastPermits, pastDates, permitSignOff } from '../src/services/projects';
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
  it('7, 4 and 2 past permits, each in one closed line after the active ones', () => {
    sheet(parcelOf('4005680043'));
    const built = cards("What's Being Built Here");
    expect(built.map((c) => [text(c, '.cp-project-title'), text(c, '.cp-past-title')])).toEqual([
      ['New Building', '7 Past Permits'],
      ['Sidewalk Shed', '2 Past Permits'],
      ['Construction Fence', '4 Past Permits'],
    ]);
    for (const c of built) {
      expect(c.querySelector<HTMLElement>('.cp-past-list')!.hidden).toBe(true);
      expect(c.lastElementChild!.className).toBe('cp-past');
    }
    expect(text(built[0], '.cp-project-count')).toBe('3 Active Permits');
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
      'General Construction Jul 2023 to Dec 2023',
      'Foundation Issued Jul 2023 · Signed off',
      'Support of Excavation Issued May 2023 · Signed off',
      'Foundation May 2023 to Dec 2023',
      'Foundation Feb 2023 to Dec 2023',
      'Foundation Jun 2022 to Oct 2026',
    ]);
    expect(events(AnalyticsEvents.PAST_PERMITS_EXPANDED)).toEqual([
      { bbl: '4005680043', job_type: 'New Building', past_count: 7 },
    ]);
  });

  it('a past permit opens to everything, with its date labelled Expired', () => {
    sheet(parcelOf('4005680043'));
    const row = pastRows(cards("What's Being Built Here")[0])[0];
    fireEvent.click(row.querySelector('button')!);
    for (const label of ['Work Status', 'Issued', 'Expired', 'Filing Reason', 'Work Permit', 'Tracking Number']) {
      expect(row.textContent).toContain(label);
    }
    expect(row.querySelector('.cp-permit-value--expired')).not.toBeNull();
  });

  it('a project with one active permit: its card, then the closed line', () => {
    sheet(parcelOf('4005680043'));
    const fence = cards("What's Being Built Here").find((c) => text(c, '.cp-project-title') === 'Construction Fence')!;
    const body = [...fence.children].slice(-2).map((e) => e.className);
    expect(body).toEqual(['cp-project-body', 'cp-past']);
  });

  it('past permits of the type the title says show only their dates, and tell screen readers the type', () => {
    sheet(parcelOf('4005680043'));
    const shed = cards("What's Being Built Here").find((c) => text(c, '.cp-project-title') === 'Sidewalk Shed')!;
    const seen = (r: Element) => {
      const title = r.querySelector('.cp-permit-title')!.cloneNode(true) as Element;
      title.querySelector('.cp-sr-only')?.remove();
      return title.textContent;
    };
    expect(pastRows(shed).map(seen)).toEqual(['Dec 2024 to Dec 2025', 'Dec 2023 to Dec 2024']);
    expect(pastRows(shed).map((r) => text(r, '.cp-sr-only'))).toEqual(['Sidewalk Shed: ', 'Sidewalk Shed: ']);
  });

  it('past permits are in the server HTML', () => {
    const html = renderParcelApp(parcelOf('4005680043'));
    expect(html).toContain('7 Past Permits');
    expect(html).toContain('Sep 2023 to Dec 2023');
  });
});

describe('Permit History keeps finished projects', () => {
  it('1016330013: the finished project there, closed; the active one keeps its own past permits', () => {
    const p = parcelOf('1016330013');
    sheet(p);
    const finished = cards('Permit History');
    expect(finished).toHaveLength(1);
    expect(text(finished[0], '.cp-project-count')).toBe('6 Past Permits');
    expect(finished[0].querySelector<HTMLElement>('.cp-project-body')!.hidden).toBe(true);
    const inside = pastRows(cards("What's Being Built Here")[0]).length;
    expect(inside + 6).toBe(p.permitHistory.length);

    fireEvent.click(section('Permit History')!.querySelector('.cp-section-header')!);
    expect(events(AnalyticsEvents.PERMIT_HISTORY_EXPANDED)).toEqual([{ parcelId: '1016330013' }]);
    fireEvent.click(finished[0].querySelector('.cp-permits-header button')!);
    expect(events(AnalyticsEvents.PAST_PERMITS_EXPANDED)).toEqual([
      { bbl: '1016330013', job_type: 'Alteration', past_count: 6 },
    ]);
    expect(events(AnalyticsEvents.ACTIVE_PERMITS_EXPANDED)).toEqual([]);
    expect(events(AnalyticsEvents.PERMIT_DETAILS_EXPANDED)).toEqual([]);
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
    expect(html).toContain('Filing Reason');
  });
});

describe('sign-off date', () => {
  const field = (label: string) =>
    [...document.querySelectorAll('.cp-permit-field')].find((f) => text(f, '.cp-permit-label') === label)?.querySelector('.cp-permit-value')
      ?.textContent;

  it('is in the permit’s card, not in the project', () => {
    sheet(parcelOf('3029770001'));
    const [card] = cards('Permit History');
    expect(text(card, '.cp-project-stage')).toBe('Filed Oct 2025 · Approved Jan 2026 · Permit signed off');
    expect(field('Signed Off')).toMatch(/^Apr \d+, 2026$/);
  });

  it('a finished project says its permits are signed off only when every one is', () => {
    const p = parcelOf('3029770001');
    const [one] = p.permitHistory;
    const last = (...permits: Permit[]) => groupPastPermits(permits, [], p.pastFilings).finished[0].project!.stage.at(-1);
    expect(last(one)).toBe('Permit signed off');
    expect(last(one, one)).toBe('All permits signed off');
    expect(last(one, { ...one, permitStatus: 'Permit Issued' })).toBe('Approved Jan 2026');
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
