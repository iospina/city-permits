// @vitest-environment jsdom
// Story 29: the project card, on real DOB permits and filings (Dec 22, 2026).
import { cleanup, render } from '@testing-library/react';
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
vi.mock('../src/hooks/useOlderPermits', () => ({ useOlderPermits: () => [] }));

import ParcelDetailSheet from '../src/components/ParcelDetailSheet';
import { attachFilings, collapseFilings } from '../lib/jobFilings';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { summarizeParcel, summaryParts } from '../src/services/parcelSummary';
import { STATUS_TEXT, describeWithProject, projectFromFiling } from '../src/services/projects';
import { track, AnalyticsEvents } from '../src/services/analytics';
import type { JobFiling, Parcel } from '../src/types';

const load = (bbl: string) =>
  JSON.parse(readFileSync(resolve(process.cwd(), `src/test/projects/${bbl}.json`), 'utf8'));
function parcelOf(bbl: string): Parcel {
  const { permits, filings } = load(bbl);
  return groupRowsIntoParcels(attachFilings(permits, collapseFilings(filings)))[0];
}
const sheet = (parcel: Parcel) =>
  render(<ParcelDetailSheet parcel={parcel} source="map" saved={false} onClose={() => {}} onBookmarkToggle={() => {}} />);
const cards = () => [...document.querySelectorAll('.cp-project-card')];
const text = (el: Element, sel: string) => el.querySelector(sel)?.textContent ?? null;

const filing = (over: Partial<JobFiling>): JobFiling => ({
  job_number: 'B00000001', filing_status: 'Permit Entire', job_type: 'New Building', building_type: 'Other',
  existing_stories: null, proposed_stories: '6', proposed_height: '65', existing_units: null, proposed_units: '10',
  floor_area: '9000', job_description: 'NEW BUILDING', filing_date: '2025-01-10T00:00:00.000',
  approved_date: '2025-06-02T00:00:00.000', first_permit_date: '2025-07-03T00:00:00.000', signoff_date: null, ...over,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T17:00:00Z') });
  vi.mocked(track).mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('project card (story 29)', () => {
  it('35-10 Steinway St: a 27-story new building, staged from the I1', () => {
    sheet(parcelOf('4006680005'));
    const [card] = cards();
    expect(text(card, '.cp-project-title')).toBe('New building');
    expect(text(card, '.cp-project-facts')).toBe('27 stories · 285 ft · 560 apartments · 497,823 sq ft');
    // S9 is in plan examiner review; the project isn't.
    expect(text(card, '.cp-project-stage')).toBe('Filed Aug 2025 · Approved Jul 2026 · First permit Jul 2026');
    expect(card.textContent).not.toMatch(/run through|review|\$|cost|owner/i);
  });

  it('its permits are listed below its own card, none lost', () => {
    const p = parcelOf('4006680005');
    sheet(p);
    const first = document.querySelector('.cp-project')!;
    const own = p.activePermits.filter((x) => x.jobFilingNumber.startsWith('Q01275800')).length;
    expect(first.querySelectorAll('.cp-permit-card').length).toBe(own);
    expect(document.querySelectorAll('.cp-permit-card').length).toBe(p.activePermits.length);
  });

  it('25-unit new building at 4005680043 comes before its alterations', () => {
    sheet(parcelOf('4005680043'));
    expect(text(cards()[0], '.cp-project-facts')).toBe('7 stories · 84 ft · 25 apartments · 39,613 sq ft');
    expect(cards().length).toBe(3);
  });

  it('two jobs, two cards, each with its own permits; new building first', () => {
    sheet(parcelOf('5078870031'));
    const groups = [...document.querySelectorAll('.cp-project')];
    expect(groups.map((g) => [text(g, '.cp-project-title'), g.querySelectorAll('.cp-permit-card').length])).toEqual([
      ['New building', 9],
      ['Alteration', 1],
    ]);
  });

  it('alteration: description in sentence case, no unchanged stories or units', () => {
    sheet(parcelOf('1006740001'));
    const titles = cards().map((c) => text(c, '.cp-project-title'));
    expect(titles).toEqual(['Alteration', 'Alteration']);
    expect(text(cards()[0], '.cp-project-description')).toMatch(/^Removal of existing gas-fired rooftop units/);
    expect(text(cards()[0], '.cp-project-facts')).toBeNull();
  });

  it('alteration: stories and units only when the filing changes them', () => {
    const alt = { job_type: 'Alteration', existing_stories: '4', proposed_stories: '6', existing_units: '8', proposed_units: '8' };
    expect(projectFromFiling(filing(alt))!.facts).toEqual(['From 4 to 6 stories']);
    expect(projectFromFiling(filing({ ...alt, existing_units: '0' }))!.facts).toEqual(['From 4 to 6 stories']);
  });

  it('demolition', () => {
    sheet(parcelOf('3011400035'));
    expect(text(cards()[0], '.cp-project-title')).toMatch(/^Demolition of an? \d+-story building$/);
    expect(projectFromFiling(filing({ job_type: 'Full Demolition', existing_stories: '8' }))!.title).toBe('Demolition of an 8-story building');
  });

  it('permits with no filing are listed last, under Other permits, with no card', () => {
    sheet(parcelOf('1000167504'));
    const last = [...document.querySelectorAll('.cp-project')].at(-1)!;
    expect(text(last, '.cp-project-other')).toBe('Other permits');
    expect(last.querySelector('.cp-project-card')).toBeNull();
    expect(last.querySelectorAll('.cp-permit-card').length).toBeGreaterThan(0);
  });

  it('a parcel with no filings at all looks as it did, and fires no card event', () => {
    const p = parcelOf('5006830001');
    sheet(p);
    expect(p.projects).toBeUndefined();
    expect(cards()).toEqual([]);
    expect(document.querySelector('.cp-project-other')).toBeNull();
    expect(document.querySelectorAll('.cp-permit-card').length).toBe(p.activePermits.length);
    expect(vi.mocked(track).mock.calls.some(([n]) => n === AnalyticsEvents.PROJECT_CARD_SHOWN)).toBe(false);
  });

  it('missing, zero or impossible values are left out', () => {
    const facts = (o: Partial<JobFiling>) => projectFromFiling(filing(o))!.facts;
    expect(facts({ proposed_units: '0', floor_area: '', proposed_height: null })).toEqual(['6 stories']);
    expect(facts({ proposed_height: '9917' })).toEqual(['6 stories', '10 apartments', '9,000 sq ft']);
    expect(facts({ proposed_stories: '1', proposed_height: '12', proposed_units: '1', building_type: '1 Family' })).toEqual([
      '1 story', '12 ft', '1 home', '9,000 sq ft',
    ]);
  });

  it('fires project_card_shown once with the bbl and job type', () => {
    sheet(parcelOf('4006680005'));
    expect(vi.mocked(track).mock.calls.filter(([n]) => n === AnalyticsEvents.PROJECT_CARD_SHOWN)).toEqual([
      ['project_card_shown', { bbl: '4006680005', job_type: 'New Building', project_count: 2 }],
    ]);
  });
});

describe('stage (story 29)', () => {
  const stage = (o: Partial<JobFiling>) => projectFromFiling(filing(o))!.stage.join(' · ');

  it('first permit is the earliest across the job’s filings', () => {
    const [f] = collapseFilings([
      { job_filing_number: 'B1-I1', job_type: 'New Building', first_permit_date: '2026-07-28T00:00:00.000' },
      { job_filing_number: 'B1-S2', job_type: 'New Building', first_permit_date: '2026-03-02T00:00:00.000' },
    ]);
    expect(f.first_permit_date).toBe('2026-03-02T00:00:00.000');
  });

  it('dates read in order, even when the I1 was approved after another filing’s permit', () => {
    expect(stage({ first_permit_date: '2025-03-03' })).toBe('Filed Jan 2025 · First permit Mar 2025 · Approved Jun 2025');
  });

  it('says the status only when the dates don’t', () => {
    expect(stage({ filing_status: 'LOC Issued', signoff_date: '2026-02-01' })).toMatch(/ · Part of the work signed off Feb 2026$/);
    expect(stage({ filing_status: 'Objections', approved_date: null, first_permit_date: null })).toBe(
      'Filed Jan 2025 · DOB asked for changes to the main plans',
    );
    expect(stage({ filing_status: 'On Hold  - Applicant Supersede Request Required' })).toMatch(/ · On hold$/);
  });

  it('never shows a DOB status or code, mapped or not', () => {
    for (const [code, words] of Object.entries(STATUS_TEXT)) {
      if (words) expect(words).not.toMatch(/LOC|QA|CPE|Permit Entire|Objections|LL 158/);
      if (words && code !== 'On Hold') expect(words).not.toBe(code);
    }
    expect(stage({ filing_status: 'Some New Code' })).toBe('Filed Jan 2025 · Approved Jun 2025 · First permit Jul 2025');
  });
});

describe('summary and page description (story 29)', () => {
  const summary = (bbl: string) => summarizeParcel(parcelOf(bbl));

  it('says what is being built, its stage and until when permits run', () => {
    // Its second job is only a construction fence: part of the site, not one more project.
    expect(summary('4006680005')).toBe(
      '27-story new building with 560 apartments. Now at the foundation and general construction stage. Permits run through August 2027.',
    );
    expect(summary('1000167504')).toBe('Alteration, now at the plumbing stage. Permits run through March 2027.');
    expect(summary('3011400035')).toBe('Demolition of a 1-story building. Permits run through January 2027.');
  });

  it('several projects: names the first card and counts the others', () => {
    expect(summary('1006740001')).toBe(
      'Alteration, now at the plumbing and structural stage. 1 more project here. Permits run through October 2027.',
    );
  });

  it('the stage is the first project’s, not another job’s newer permits', () => {
    const p = parcelOf('1006740001');
    p.activePermits = p.activePermits.map((x) =>
      x.jobFilingNumber.startsWith('M01272657') ? { ...x, issuedDate: '2026-12-20T00:00:00.000' } : x,
    );
    expect(summarizeParcel(p)).toMatch(/^Alteration, now at the plumbing and structural stage\./);
  });

  it('an alteration with only site protection says what for', () => {
    const p = parcelOf('4006680005');
    const fence = p.activePermits.filter((x) => x.jobFilingNumber.startsWith('Q01407428'));
    const only = { ...p, activePermits: fence, projects: p.projects!.filter((x) => x.jobNumber === 'Q01407428') };
    expect(summarizeParcel(only)).toBe('Alteration, for a construction fence. The permit runs through April 2027.');
  });

  it('with no filing, the summary is worded as before', () => {
    expect(summarizeParcel({ ...parcelOf('4006680005'), projects: undefined })).toMatch(/^New building, now at the/);
  });

  it('medium weight on what is being built, the stage and the date', () => {
    const em = (t: string) => summaryParts(t).filter((x) => x.em).map((x) => x.text);
    expect(em(summary('4006680005')!)).toEqual(['27-story new building', 'foundation', 'general construction', 'August 2027']);
    expect(em(summary('1000167504')!)).toEqual(['Alteration', 'plumbing', 'March 2027']);
    expect(em(summary('3011400035')!)).toEqual(['Demolition', 'January 2027']);
  });

  it('the page description is the summary without the date', () => {
    const p = parcelOf('4006680005');
    expect(describeWithProject(p.projects![0], summarizeParcel(p))).toBe(
      '27-story new building with 560 apartments. Now at the foundation and general construction stage.',
    );
  });

  it('an alteration’s description goes in the page description only when it fits whole', () => {
    const alt = (d: string) => projectFromFiling(filing({ job_type: 'Alteration', job_description: d }))!;
    const short = alt('REPLACE EXISTING BOILER.');
    expect(describeWithProject(short, 'Alteration, now at the boiler stage. The permit runs through May 2027.')).toBe(
      'Alteration: replace existing boiler. Now at the boiler stage.',
    );
    expect(describeWithProject(short, 'Alteration, for a scaffold. Permits run through May 2027.')).toBe(
      'Alteration: replace existing boiler.',
    );
    expect(describeWithProject(alt('x '.repeat(100)), 'Alteration, now at the boiler stage.')).toBe(
      'Alteration, now at the boiler stage.',
    );
  });
});
