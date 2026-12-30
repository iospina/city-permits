// ---------------------------------------------------------------------------
// lib/missingBbl.ts (story 36)
// Some permits arrive from DOB with an empty BBL (4% of the active ones in
// December 2026), mostly for buildings too new to be in the city's maps. The
// app groups by BBL, so they were loaded and never shown.
//
// The nightly sync builds the BBL out of the same permit's borough, block and
// lot. A BBL that DOB did fill in is never touched. Then, for its place:
//   - The lot has other permits that came with a BBL: these take the place
//     (address, area and point) that those give it, so a page that already
//     worked gains the permits it was missing and nothing else moves. Their
//     own door number is lost; nothing shows it.
//   - The lot is new to the app: the permit keeps its own address and point.
//     With no point, or one over 500 m from the lot, it takes the lot's from
//     PLUTO. With neither, it has a page but no dot on the map: never a guess.
//     The same goes for the neighborhood, from its point (story 39).
//     A garage or rear building goes under the house it belongs to ("47GAR"
//     under "47"), so it doesn't name the page.
// ---------------------------------------------------------------------------

import { neighborhoodAt, neighborhoodsUrl, type Neighborhoods } from './neighborhoods.js';
import { pickParcelRow } from '../src/services/parcelGrouping.js';
import type { RawPermitRow } from '../src/types/index.js';

const DOB_NOW_URL = 'https://data.cityofnewyork.us/resource/rbx6-tga4.json';
const PLUTO_URL = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';
const LOTS_PER_REQUEST = 150;
const MAX_KM_FROM_LOT = 0.5;

const BOROUGHS: Record<string, string> = {
  MANHATTAN: '1',
  BRONX: '2',
  BROOKLYN: '3',
  QUEENS: '4',
  'STATEN ISLAND': '5',
};

/** What a permit says about where it is; the rest is about the work. */
const PLACE = [
  'house_no', 'street_name', 'bin', 'nta', 'census_tract',
  'community_board', 'council_district', 'latitude', 'longitude',
] as const;

export interface PlacedRow extends Partial<Record<(typeof PLACE)[number], string>> {
  bbl?: string;
  borough?: string;
  block?: string;
  lot?: string;
}
type Point = { latitude: string; longitude: string };
type FetchJson = <T>(url: URL, label: string) => Promise<T>;

/**
 * DOB's stand-ins, not lots: its test records ("1 INVALID LANE", block 1 lot
 * 1), and the block of nines it files street work and events under ("1
 * MANHATTAN PLAZA", "1 DEP PLAZA"). Only Queens has a real block 9999.
 */
function isPlaceholder(bbl: string): boolean {
  const block = bbl.slice(1, 6);
  return bbl === '1000010001' || block === '99999' || (block === '09999' && bbl[0] !== '4');
}

/** "BROOKLYN", "2502", "1" -> "3025020001". Null if there's no real lot in it. */
export function bblFromLot(row: PlacedRow): string | null {
  const borough = BOROUGHS[(row.borough ?? '').trim().toUpperCase()];
  const block = (row.block ?? '').trim();
  const lot = (row.lot ?? '').trim();
  if (!borough || !/^\d{1,5}$/.test(block) || !/^\d{1,4}$/.test(lot) || !Number(block) || !Number(lot)) return null;
  const bbl = borough + block.padStart(5, '0') + lot.padStart(4, '0');
  return isPlaceholder(bbl) ? null : bbl;
}

/** "47GAR", "119-12 GAR", "155REAR" -> the house it belongs to; else null. */
const mainHouse = (house: string | undefined) => /^(.*\d)\s*(?:GAR|GARAGE|REAR)$/i.exec((house ?? '').trim())?.[1] ?? null;

const located = (r: Partial<Point> | undefined): r is Point => Boolean(Number(r?.latitude) && Number(r?.longitude));

function kmBetween(a: Point, b: Point): number {
  const lat = (Number(a.latitude) - Number(b.latitude)) * 111.2;
  const lng = (Number(a.longitude) - Number(b.longitude)) * 84.3; // at New York's latitude
  return Math.hypot(lat, lng);
}

function byBbl<T extends { bbl?: string }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const bbl = String(r.bbl ?? '').split('.')[0]; // PLUTO's come as "3025020001.00000000"
    const list = out.get(bbl);
    if (list) list.push(r);
    else out.set(bbl, [r]);
  }
  return out;
}

async function fetchByLots<T>(base: string, params: Record<string, string>, lots: string[], fetchJson: FetchJson, label: string): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < lots.length; i += LOTS_PER_REQUEST) {
    const url = new URL(base);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('$where', `bbl in(${lots.slice(i, i + LOTS_PER_REQUEST).join(',')})`);
    url.searchParams.set('$limit', '50000');
    out.push(...(await fetchJson<T[]>(url, label)));
  }
  return out;
}

/**
 * Gives each row (all with an empty BBL) its BBL and place, in place. Rows
 * with no real lot are left as they came, and stay out of the app.
 * `inTable`: the rows of those lots that did come with a BBL, latest first.
 * Throws if DOB fails. If PLUTO does, the rows keep the point they have.
 */
export async function fillMissingBbls(
  rows: PlacedRow[],
  inTable: (bbls: string[]) => Promise<PlacedRow[]>,
  fetchJson: FetchJson,
): Promise<{ permits: number; lots: number; newLots: number }> {
  const lots = new Map<string, PlacedRow[]>();
  for (const r of rows) {
    const bbl = r.bbl ? null : bblFromLot(r);
    if (bbl) lots.set(bbl, [...(lots.get(bbl) ?? []), r]);
  }
  const bbls = [...lots.keys()];
  const known = byBbl(await inTable(bbls));
  // Lots whose other permits are all older than the table: their pages read
  // them live from DOB, so their place comes from there too.
  const rest = bbls.filter((b) => !known.has(b));
  const older = byBbl(
    await fetchByLots<PlacedRow>(DOB_NOW_URL, { $select: `bbl,${PLACE.join(',')}`, $order: 'issued_date DESC' }, rest, fetchJson, 'older permits of lots with no BBL'),
  );
  let pluto = new Map<string, Point[]>();
  try {
    pluto = byBbl(await fetchByLots<Point & { bbl: string }>(PLUTO_URL, { $select: 'bbl,latitude,longitude' }, bbls, fetchJson, 'PLUTO'));
  } catch (err) {
    console.warn('[sync] PLUTO failed; permits with no BBL keep their own point:', err);
  }

  let permits = 0;
  let newLots = 0;
  const unnamed: PlacedRow[] = [];
  for (const [bbl, list] of lots) {
    const others = known.get(bbl) ?? older.get(bbl);
    const place = others && (pickParcelRow(others as unknown as RawPermitRow[]) as unknown as PlacedRow);
    if (!place) newLots += 1;
    const lotPoint = pluto.get(bbl)?.find(located);
    const sibling = list.find(located);
    const siblingPoint = sibling && { latitude: sibling.latitude!, longitude: sibling.longitude! };
    for (const r of list) {
      permits += 1;
      r.bbl = bbl;
      const own = located(r) ? { latitude: r.latitude, longitude: r.longitude } : siblingPoint;
      if (place) for (const k of PLACE) r[k] = place[k] ?? undefined;
      const main = place ? null : mainHouse(r.house_no);
      const house = main && list.find((o) => o.house_no?.trim() === main && o.street_name === r.street_name);
      if (house) {
        r.house_no = house.house_no;
        r.bin = house.bin;
      }
      if (!place && !r.nta) unnamed.push(r);
      if (located(place)) continue;
      const point = !own || (lotPoint && kmBetween(own, lotPoint) > MAX_KM_FROM_LOT) ? lotPoint : own;
      r.latitude = point?.latitude;
      r.longitude = point?.longitude;
    }
  }

  const toName = unnamed.filter((r): boolean => located(r));
  if (toName.length) {
    try {
      const areas = await fetchJson<Neighborhoods>(neighborhoodsUrl(), 'neighborhoods');
      for (const r of toName) r.nta = neighborhoodAt([Number(r.longitude), Number(r.latitude)], areas) ?? undefined;
    } catch (err) {
      console.warn('[sync] neighborhoods failed; those permits show only the borough:', err);
    }
  }
  return { permits, lots: lots.size, newLots };
}
