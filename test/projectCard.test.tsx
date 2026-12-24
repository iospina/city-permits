// @vitest-environment jsdom
// Story 29: the project card, on real DOB permits and filings (Dec 22, 2026).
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

import ParcelDetailSheet from '../src/components/ParcelDetailSheet';
import { attachFilings, collapseFilings } from '../lib/jobFilings';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { summarizeParcel, summaryParts } from '../src/services/parcelSummary';
import { STATUS_TEXT, describeWithProject, projectFromFiling, sameDescription, sortProjects } from '../src/services/projects';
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
const nested = (el: Element) => [...el.querySelectorAll('.cp-permit-card--nested')];
const toggle = (card: Element) => card.querySelector('.cp-permits-header button')!;
const summaryOf = (els: Element[]) =>
  els.map((c) => [
    text(c, '.cp-project-title'),
    c.querySelector('.cp-project-icon')?.className.match(/--(\w+)/)?.[1] ?? null,
    text(c, '.cp-project-count'),
  ]);
const expands = () => vi.mocked(track).mock.calls.filter(([n]) => n === AnalyticsEvents.PERMIT_DETAILS_EXPANDED).length;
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
    expect(text(card, '.cp-project-title')).toBe('New Building');
    expect(text(card, '.cp-project-facts')).toBe('27 stories · 285 ft · 560 apartments · 497,823 sq ft');
    // S9 is in plan examiner review; the project isn't.
    expect(text(card, '.cp-project-fields')).toBe('ApprovedJul 2026StatusPermits active');
    expect(card.textContent).not.toMatch(/run through|review|\$|cost|owner/i);
  });

  it('holds its own permits, closed, and none is lost', () => {
    const p = parcelOf('4006680005');
    sheet(p);
    const own = p.activePermits.filter((x) => x.jobFilingNumber.startsWith('Q01275800')).length;
    expect(nested(cards()[0]).length).toBe(own);
    expect(text(cards()[0], '.cp-project-count')).toBe(`${own} Active Permits`);
    expect(cards()[0].querySelector('.cp-permit-field')).toBeNull();
  });

  it('three projects and a permit with no filing: totals, order, titles and icons', () => {
    sheet(parcelOf('3054840001'));
    expect(text(document.body, '.cp-section-totals')).toBe('3 projects · 9 active permits');
    expect(summaryOf(cards())).toEqual([
      ['New Building', 'building', '6 Active Permits'],
      ['Sidewalk Shed', 'site', '1 Active Permit'],
      ['Construction Fence', 'site', '1 Active Permit'],
      ['Other Permits', null, '1 Active Permit'],
    ]);
    expect(text(cards()[3], '.cp-project-description')).toBe("Their project filing isn't in DOB's public data.");
  });

  it('every project starts closed and keeps its header', () => {
    sheet(parcelOf('3054840001'));
    expect(cards().map((c) => !c.querySelector<HTMLElement>('.cp-project-body')!.hidden)).toEqual([false, false, false, false]);
    expect(text(cards()[1], '.cp-project-status dd')).toBe('Permit active');
    fireEvent.click(toggle(cards()[3]));
    expect(nested(cards()[3]).map((n) => n.textContent)).toEqual([expect.stringMatching(/^PlumbingIssued/)]);
  });

  it('a closed permit shows its work type and expiration; open, everything', () => {
    sheet(parcelOf('3054840001'));
    const permit = nested(cards()[0]).find((n) => n.textContent!.startsWith('Sprinklers'))!;
    expect(text(permit, '.cp-permit-title')).toBe('Sprinklers Expires Dec 25, 2026');
    fireEvent.click(permit.querySelector('button')!);
    for (const label of ['Issued', 'Expires', 'Work Permit']) {
      expect(permit.textContent).toContain(label);
    }
    expect(expands()).toBe(1);
  });

  it('a single permit opens whole from its heading, with no title or chevron of its own', () => {
    sheet(parcelOf('3054840001'));
    const shed = cards()[1];
    expect(text(shed, '.cp-project-count')).toBe('1 Active Permit');
    expect(toggle(shed).getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle(shed));
    const [permit] = nested(shed);
    expect(nested(shed)).toHaveLength(1);
    expect(permit.querySelector('.cp-permit-title')).toBeNull();
    expect(permit.querySelector('.cp-permit-chevron')).toBeNull();
    expect(text(permit, '.cp-permit-label')).toBe('Issued');
    expect(permit.textContent).toContain('Work Permit');
    fireEvent.click(toggle(shed));
    expect(shed.querySelector<HTMLElement>('.cp-project-body')!.hidden).toBe(true);
  });

  it('opening a list counts the list; the permit too when it is the only one', () => {
    const p = parcelOf('3054840001');
    sheet(p);
    const opened = (name: string) => vi.mocked(track).mock.calls.filter(([n]) => n === name).map(([, x]) => x);
    // Six permits: only the list, until one is opened.
    fireEvent.click(toggle(cards()[0]));
    expect(opened(AnalyticsEvents.ACTIVE_PERMITS_EXPANDED)).toEqual([
      { bbl: '3054840001', job_type: 'New Building', active_count: 6 },
    ]);
    expect(expands()).toBe(0);
    fireEvent.click(nested(cards()[0])[0].querySelector('button')!);
    expect(opened(AnalyticsEvents.PERMIT_DETAILS_EXPANDED)).toEqual([
      expect.objectContaining({ bbl: '3054840001', permit_state: 'active', opened_from: 'card' }),
    ]);
    // One permit: both, once. Closing counts nothing.
    fireEvent.click(toggle(cards()[1]));
    fireEvent.click(toggle(cards()[1]));
    expect(opened(AnalyticsEvents.ACTIVE_PERMITS_EXPANDED)[1]).toEqual(
      { bbl: '3054840001', job_type: 'Alteration', active_count: 1 },
    );
    expect(expands()).toBe(2);
    expect(opened(AnalyticsEvents.PERMIT_DETAILS_EXPANDED)[1]).toMatchObject({ permit_state: 'active', opened_from: 'heading' });
    // Permits with no filing count the same, with no job type.
    fireEvent.click(toggle(cards()[3]));
    expect(opened(AnalyticsEvents.ACTIVE_PERMITS_EXPANDED)[2]).toEqual({ bbl: '3054840001', job_type: null, active_count: 1 });
  });

  it('the research invite also shows when a project is opened, once per visit', () => {
    sessionStorage.clear();
    localStorage.clear();
    sheet(parcelOf('3054840001'));
    const invites = () => document.querySelectorAll('.cp-research-invite').length;
    expect(invites()).toBe(0);
    fireEvent.click(toggle(cards()[1]));
    expect(cards()[1].querySelector('.cp-research-invite')).not.toBeNull();
    fireEvent.click(toggle(cards()[2]));
    expect(invites()).toBe(1);
    expect(
      vi.mocked(track).mock.calls.filter(([n]) => n === AnalyticsEvents.RESEARCH_INVITE_SHOWN),
    ).toHaveLength(1);
  });

  it('has no chevron of its own: active and past permits open separately', () => {
    sheet(parcelOf('4006680005'));
    const [card] = cards();
    expect(card.querySelector('.cp-project-header button')).toBeNull();
    const button = toggle(card);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(button);
    expect(card.querySelector<HTMLElement>('.cp-project-body')!.hidden).toBe(false);
    expect(card.querySelector<HTMLElement>('.cp-past-list')?.hidden ?? true).toBe(true);
  });

  it('a single permit whose type the title doesn’t say keeps its work type', () => {
    const p = parcelOf('4006680005');
    const gc = p.activePermits.find((x) => x.workType === 'General Construction')!;
    sheet({ ...p, activePermits: [gc], projects: p.projects!.slice(0, 1) });
    expect(text(nested(cards()[0])[0], '.cp-permit-title')).toBe('General Construction');
    expect(cards()[0].textContent).not.toContain('Work Type');
    expect(expands()).toBe(0);
  });

  it('the job description shows once: on the project', () => {
    const p = parcelOf('3054840001');
    sheet(p);
    const shed = cards()[1];
    fireEvent.click(toggle(shed));
    expect(text(shed, '.cp-project-description')).toBe(p.projects![1].description);
    expect(shed.textContent).not.toContain('Job Description');
  });

  it('no permit repeats what belongs to the filing (story 32)', () => {
    sheet(parcelOf('1006740001'));
    const [alteration] = cards();
    for (const n of nested(alteration)) fireEvent.click(n.querySelector('button')!);
    for (const n of nested(alteration)) {
      expect(n.textContent).not.toMatch(/Job Description|Approved|Work Location|Cost|Filing|Sequence|Tracking/);
    }
  });

  it('says what it is, how big it is, where it stands, in that order (story 32)', () => {
    const p = parcelOf('3054840001');
    sheet({ ...p, projects: p.projects!.map((x) => ({ ...x, cost: 25000 })) });
    expect(text(cards()[0], '.cp-project-text')).toMatch(/^New Building\d+ stories/);
    expect([...cards()[1].querySelector('.cp-project-text')!.children].map((e) => e.className)).toEqual([
      'cp-project-title', 'cp-project-description',
    ]);
    expect([...cards()[1].children].slice(0, 3).map((e) => e.className)).toEqual([
      'cp-project-header', 'cp-project-fields', 'cp-permits-header cp-card-toggle',
    ]);
    // Each fact under its key, not the permits' rows.
    expect([...cards()[1].querySelectorAll('dt')].map((e) => e.textContent)).toEqual([
      'Estimated Cost', expect.stringMatching(/^(Approved|Filed)$/), 'Status',
    ]);
  });

  it('descriptions that count as the same', () => {
    expect(sameDescription('INSTALL  shed as per plans.', 'Install shed as per plans')).toBe(true);
    expect(sameDescription('Install shed', 'Install shed as per plans.')).toBe(true);
    expect(sameDescription('Install a shed, as per plans', 'Install a shed as per plans')).toBe(true);
    expect(sameDescription(`New 8\'-0" construction fence`, `New 8'-0 construction fence`)).toBe(true);
    expect(sameDescription('Install shed', 'Remove shed')).toBe(false);
    expect(sameDescription('', 'Install shed')).toBe(false);
  });

  it('when one is the beginning of the other, the project shows the longer', () => {
    const p = parcelOf('3054840001');
    const longer = `${p.projects![1].description.replace(/[.…]+$/, '')} and one more thing.`;
    const job = p.projects![1].jobNumber;
    sheet({
      ...p,
      activePermits: p.activePermits.map((x) => (x.jobFilingNumber.startsWith(job) ? { ...x, jobDescription: longer } : x)),
    });
    expect(text(cards()[1], '.cp-project-description')).toBe(longer);
    expect(cards()[1].textContent).not.toContain('Job Description');
  });

  it('two alterations: work types as title only when all permits share one', () => {
    sheet(parcelOf('1006740001'));
    expect(summaryOf(cards())).toEqual([
      ['Alteration', 'alteration', '4 Active Permits'],
      ['Curb Cut', 'alteration', '1 Active Permit'],
    ]);
    expect(text(cards()[0], '.cp-project-description')).toMatch(/^Removal of existing gas-fired rooftop units/);
    expect(text(cards()[0], '.cp-project-facts')).toBeNull();
  });

  it('titles of alterations', () => {
    const title = (types: string[], job_type = 'Alteration') => projectFromFiling(filing({ job_type }), types)!.title;
    expect(title(['Solar', 'Solar'])).toBe('Solar');
    expect(title(['General Construction'])).toBe('Alteration');
    expect(title(['Protection and Mechanical Methods'])).toBe('Alteration');
    expect(title(['Plumbing', 'Structural'])).toBe('Alteration');
    expect(title(['Suspended Scaffold'])).toBe('Suspended scaffold');
    expect(title(['Supported Scaffold', 'Sidewalk Shed'])).toBe('Sidewalk shed and scaffold');
    // A new building with only its fence up is still a new building.
    expect(title(['Construction Fence'], 'New Building')).toBe('New building');
  });

  it('order: actual work first, then new buildings, then the most recent job', () => {
    const p = (job_number: string, job_type: string, filing_date: string, types: string[]) =>
      projectFromFiling(filing({ job_number, job_type, filing_date }), types)!;
    const sorted = sortProjects([
      p('SHED', 'Alteration', '2026-12-01', ['Sidewalk Shed']),
      p('NBFENCE', 'New Building', '2024-01-01', ['Construction Fence']),
      p('OLD', 'Alteration', '2025-01-01', ['Plumbing']),
      p('NEW', 'Alteration', '2026-06-01', ['General Construction']),
      p('NB', 'New Building', '2023-01-01', ['Foundation']),
    ]);
    expect(sorted.map((x) => x.jobNumber)).toEqual(['NB', 'NEW', 'OLD', 'NBFENCE', 'SHED']);
  });

  it('alteration: stories and units only when the filing changes them', () => {
    const alt = { job_type: 'Alteration', existing_stories: '4', proposed_stories: '6', existing_units: '8', proposed_units: '8' };
    expect(projectFromFiling(filing(alt))!.facts).toEqual(['From 4 to 6 stories']);
    expect(projectFromFiling(filing({ ...alt, existing_units: '0' }))!.facts).toEqual(['From 4 to 6 stories']);
    // From no homes to some only when it changes the certificate of occupancy.
    const conversion = { ...alt, job_type: 'Alteration CO', proposed_stories: '4', existing_units: '0', proposed_units: '337' };
    expect(projectFromFiling(filing(conversion))!.facts).toEqual(['From 0 to 337 apartments']);
  });

  it('demolition', () => {
    sheet(parcelOf('3011400035'));
    expect(summaryOf(cards())).toEqual([['Demolition of a 1-Story Building', 'demolition', '2 Active Permits']]);
    expect(text(document.body, '.cp-section-totals')).toBe('1 project · 2 active permits');
    expect(projectFromFiling(filing({ job_type: 'Full Demolition', existing_stories: '8' }))!.title).toBe('Demolition of an 8-story building');
  });

  it('only a permit with no filing: "Active permits", open, no project counted, no event', () => {
    const p = parcelOf('3009850004');
    sheet(p);
    expect(p.projects).toBeUndefined();
    expect(text(document.body, '.cp-section-totals')).toBe('1 active permit');
    expect(summaryOf(cards())).toEqual([['Active Permits', null, '1 Active Permit']]);
    expect(nested(cards()[0]).length).toBe(1);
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
  const stage = (o: Partial<JobFiling>) => projectFromFiling(filing(o))!.stage.map(([k, v]) => (k === 'Status' ? v : `${k} ${v}`)).join(' · ');

  it('first permit is the earliest across the job’s filings', () => {
    const [f] = collapseFilings([
      { job_filing_number: 'B1-I1', job_type: 'New Building', first_permit_date: '2026-07-28T00:00:00.000' },
      { job_filing_number: 'B1-S2', job_type: 'New Building', first_permit_date: '2026-03-02T00:00:00.000' },
    ]);
    expect(f.first_permit_date).toBe('2026-03-02T00:00:00.000');
  });

  it('only the filing’s own dates: permits and sign-offs are in their cards', () => {
    expect(stage({ first_permit_date: '2025-03-03' })).toBe('Approved Jun 2025');
    expect(stage({ approved_date: null })).toBe('Filed Jan 2025');
    expect(stage({ filing_status: 'LOC Issued', signoff_date: '2026-02-01' })).toBe('Approved Jun 2025');
  });

  it('says the status only when the dates don’t', () => {
    expect(stage({ filing_status: 'CO Issued', signoff_date: '2026-02-01' })).toMatch(/ · Certificate of occupancy issued Feb 2026$/);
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
    expect(stage({ filing_status: 'Some New Code' })).toBe('Approved Jun 2025');
  });
});

describe('estimated cost: the job’s, on the project', () => {
  const raw = (n: string, cost: string | undefined, permit = true) => ({
    job_filing_number: `M00635572-${n}`,
    job_type: 'Alteration',
    initial_cost: cost,
    ...(permit ? { first_permit_date: '2024-08-08T00:00:00.000' } : {}),
  });
  const cost = (...rows: ReturnType<typeof raw>[]) => collapseFilings(rows)[0].cost;

  it('one filing: DOB’s number; several with permits: each once, amendments left out', () => {
    expect(cost(raw('I1', '10500'))).toBe('10500');
    // 1000290024: 12 permits under the I1 and one under the S1.
    expect(cost(raw('I1', '254666.82'), raw('S1', '70000'), raw('P1', '204666.78', false), raw('S2', '9', false))).toBe('324667');
  });

  it('one with no amount, or two the same: the initial filing’s alone', () => {
    expect(cost(raw('I1', '66000'), raw('S1', '0'), raw('S2', '5000'))).toBe('66000');
    expect(cost(raw('I1', '94000'), raw('S1', '94000'))).toBe('94000');
    expect(cost(raw('I1', '0'), raw('S1', '30000'))).toBeNull();
    expect(cost(raw('I1', undefined))).toBeNull();
  });

  it('shows on the project, never on a permit, and nothing when there is none', () => {
    const p = parcelOf('4006680005');
    sheet({ ...p, projects: p.projects!.map((x) => ({ ...x, cost: 6000000 })) });
    expect(text(cards()[0], '.cp-project-facts')).toBe('27 stories · 285 ft · 560 apartments · 497,823 sq ft');
    expect(text(cards()[0], '.cp-project-fields')).toBe('Estimated Cost$6,000,000ApprovedJul 2026StatusPermits active');
    fireEvent.click(toggle(cards()[0]));
    fireEvent.click(nested(cards()[0])[0].querySelector('button')!);
    expect(nested(cards()[0])[0].textContent).toContain('Work Permit');
    expect(nested(cards()[0])[0].textContent).not.toMatch(/cost/i);
    cleanup();
    sheet(p);
    expect(document.body.textContent).not.toMatch(/estimated/i);
  });
});

describe('summary and page description (story 29)', () => {
  const summary = (bbl: string) => summarizeParcel(parcelOf(bbl));

  it('says what is being built, its stage and until when permits run', () => {
    expect(summary('4006680005')).toBe(
      '27-story new building with 560 apartments. Now at the foundation and general construction stage. Permits run through August 2027.',
    );
    expect(summary('1000167504')).toBe('Alteration, now at the plumbing stage. Permits run through March 2027.');
    expect(summary('3011400035')).toBe('Demolition of a 1-story building. Permits run through January 2027.');
  });

  it('several projects: names the first card and doesn’t count the rest', () => {
    expect(summary('1006740001')).toBe('Alteration, now at the plumbing and structural stage. Permits run through October 2027.');
    expect(summary('3054840001')).toMatch(/^6-story new building with \d+ apartments?\. Now at the /);
  });

  it('the stage is the first project’s, not another job’s newer permits', () => {
    const p = parcelOf('1006740001');
    p.activePermits = p.activePermits.map((x) =>
      x.jobFilingNumber.startsWith('M01272657') ? { ...x, issuedDate: '2026-12-20T00:00:00.000' } : x,
    );
    expect(summarizeParcel(p)).toMatch(/^Alteration, now at the plumbing and structural stage\./);
  });

  it('only a shed, fence or scaffold: the summary says it like the card’s title', () => {
    const p = parcelOf('4006680005');
    const fence = p.activePermits.filter((x) => x.jobFilingNumber.startsWith('Q01407428'));
    const only = { ...p, activePermits: fence, projects: p.projects!.filter((x) => x.jobNumber === 'Q01407428') };
    expect(summarizeParcel(only)).toBe('Construction fence. The permit runs through April 2027.');
    expect(summaryParts(summarizeParcel(only)!).filter((x) => x.em).map((x) => x.text)).toEqual(['Construction fence', 'April 2027']);
    const [fenceProject] = only.projects;
    expect(describeWithProject({ ...fenceProject, description: 'Temporary fence as per plans. More.' }, summarizeParcel(only))).toBe(
      'Construction fence: temporary fence as per plans.',
    );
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
