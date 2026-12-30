// Story 39: several new buildings, street names, neighborhoods.
import { describe, expect, it, vi } from 'vitest';
import { fillMissingBbls, type PlacedRow } from '../lib/missingBbl';
import { neighborhoodAt, type Neighborhoods } from '../lib/neighborhoods';
import { describeBuildings, describeWithProject, projectFromFiling } from '../src/services/projects';
import { summarizeParcel, summaryParts } from '../src/services/parcelSummary';
import type { JobFiling, Parcel, Permit } from '../src/types';
import { formatStreetAddress } from '../src/utils/formatters';

const nb = (stories: string | null, units: string | null, rest: Partial<JobFiling> = {}, n = Math.random()) =>
  projectFromFiling({ job_number: `Q${n}`, job_type: 'New Building', proposed_stories: stories, proposed_units: units, building_type: 'Other', floor_area: '20000', ...rest } as JobFiling)!;
const FAMILY = { building_type: '2 Family', floor_area: '3000' };
const GARAGE = { building_type: '2 Family', floor_area: '300' };

describe('several new buildings', () => {
  it('names them together', () => {
    expect(describeBuildings([nb('12', '210'), nb('30', '287'), nb('40', '526')])).toBe('3 new buildings of 12, 30 and 40 stories, with 1,023 apartments.');
    expect(describeBuildings([nb('3', '2', FAMILY), nb('3', '2', FAMILY)])).toBe('2 new buildings of 3 stories, with 4 homes.');
    expect(describeBuildings([nb('14', '100'), nb('2', '10'), nb('9', '100'), nb('5', '100')])).toBe('4 new buildings of 2 to 14 stories, with 310 apartments.');
    expect(describeBuildings([nb('3', '0'), nb('5', '0')])).toBe('2 new buildings of 3 and 5 stories.');
    expect(describeBuildings([nb('1', '0'), nb('1', '0')])).toBe('2 new buildings of 1 story.');
    // Homes and apartments on one lot.
    expect(describeBuildings([nb('3', '2', FAMILY), nb('6', '20')])).toBe('2 new buildings of 3 and 6 stories, with 22 homes.');
  });

  it("leaves out what one of them doesn't say, never an incomplete total", () => {
    expect(describeBuildings([nb('12', '210'), nb('30', null)])).toBe('2 new buildings of 12 and 30 stories.');
    expect(describeBuildings([nb(null, '210'), nb('30', '5')])).toBe('2 new buildings with 215 apartments.');
    expect(describeBuildings([nb('', ''), nb('30', '5')])).toBe('2 new buildings.');
  });

  it("a garage isn't another building", () => {
    expect(describeBuildings([nb('1', '0', GARAGE), nb('2', '2', FAMILY)])).toBeNull();
    expect(describeBuildings([nb('1', '2', { ...GARAGE, floor_area: '180' }), nb('2', '2', FAMILY)])).toBeNull();
    expect(describeBuildings([nb('1', '0', GARAGE), nb('2', '2', FAMILY), nb('2', '2', FAMILY)])).toBe('2 new buildings of 2 stories, with 4 homes.');
    // A small home is a building; so is a doctor's office.
    expect(describeBuildings([nb('1', '1', { building_type: '1 Family', floor_area: '320' }), nb('2', '2', FAMILY)])).toContain('with 3 homes');
    expect(describeBuildings([nb('1', '0', { floor_area: '2691' }), nb('2', '1')])).toContain('2 new buildings');
  });

  it('in the summary, with no stage; with a garage, the house', () => {
    const permit = (job: string, workType: string) =>
      ({ workPermit: `${job}-I1-X`, jobFilingNumber: `${job}-I1`, workType, permitStatus: 'Permit Issued', issuedDate: '2026-11-01', expiredDate: '2027-10-05', isActive: true }) as Permit;
    const parcel = (...projects: Parcel['projects'] & object) =>
      ({ activePermits: [permit('Q1', 'Plumbing'), permit('Q2', 'Structural')], permitHistory: [], projects }) as unknown as Parcel;
    const now = new Date('2026-12-30T12:00:00Z');
    const two = summarizeParcel(parcel(nb('12', '210', {}, 1), nb('30', '287', {}, 2)), now)!;
    expect(two).toBe('2 new buildings of 12 and 30 stories, with 497 apartments. Permits run through October 2027.');
    expect(summaryParts(two).filter((p) => p.em).map((p) => p.text)).toEqual(['2 new buildings', 'October 2027']);
    expect(describeWithProject(nb('12', '210'), two)).toBe('2 new buildings of 12 and 30 stories, with 497 apartments.');
    expect(summarizeParcel(parcel(nb('1', '0', GARAGE, 1), nb('2', '2', FAMILY, 2)), now)).toBe(
      '2-story new building with 2 homes. Now at the structural stage. Permits run through October 2027.',
    );
  });
});

it("abbreviates the street's type, not its name", () => {
  for (const [raw, shown] of [
    ['47 TERRACE COURT', '47 Terrace Ct'], ['200 COURT STREET', '200 Court St'], ['1 HOLLIS COURT BOULEVARD', '1 Hollis Court Blvd'],
    ['10 SAINT MARKS AVENUE', '10 St Marks Ave'], ['5 AVENUE J', '5 Ave J'], ['200 PARK AVENUE SOUTH', '200 Park Ave South'],
    ['1251 AVENUE OF THE AMERICAS', '1251 Ave Of The Americas'], ['800 6 AVENUE', '800 6th Ave'],
  ])
    expect(formatStreetAddress(raw)).toBe(shown);
});

describe('the neighborhood of a point', () => {
  const square = (a: number, b: number): [number, number][] => [[a, a], [b, a], [b, b], [a, b], [a, a]];
  const areas: Neighborhoods = { features: [{ properties: { ntaname: 'Greenpoint' }, geometry: { coordinates: [[square(0, 10), square(4, 6)]] } }] };

  it('is the area it falls in, not a hole in it', () => {
    expect(neighborhoodAt([1, 1], areas)).toBe('Greenpoint');
    expect(neighborhoodAt([5, 5], areas)).toBeNull();
    expect(neighborhoodAt([11, 1], areas)).toBeNull();
  });

  it('is given to new lots that came without one, when they have a point', async () => {
    const row = (lot: string, rest: PlacedRow = {}): PlacedRow => ({ borough: 'Brooklyn', block: '2502', lot, house_no: '1', street_name: 'A ST', longitude: '1', latitude: '1', ...rest });
    const fetcher = (fail = false) => vi.fn(async (url: URL) => {
      if (!url.pathname.includes('9nt8')) return [];
      if (fail) throw new Error('down');
      return areas;
    }) as never;
    const rows = [row('1'), row('2', { nta: 'As it came' }), row('3', { longitude: undefined, latitude: undefined })];
    await fillMissingBbls(rows, async () => [], fetcher());
    expect(rows.map((r) => r.nta)).toEqual(['Greenpoint', 'As it came', undefined]);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const down = [row('1')];
    await fillMissingBbls(down, async () => [], fetcher(true));
    expect([down[0].bbl, down[0].nta]).toEqual(['3025020001', undefined]);
  });
});
