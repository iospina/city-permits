// ---------------------------------------------------------------------------
// lib/parcelData.ts
// Shared parcel lookup for /parcel/{bbl} (server render) and
// /api/parcels/{bbl} (client fetch), so both agree on what a parcel is.
//
// The permits table holds active permits plus every permit issued in the
// last 2 years (story 23, see lib/sync.ts). Rows there give:
//   active   - at least one active permit: indexed, in the sitemap.
//   recent   - none active, but in the table: past permits from the window.
//              Indexed and in the sitemap when one was issued in the window
//              (isIndexable), so finished work stays in Google.
// When a BBL has no rows there, we ask DOB NOW (rbx6-tga4) live to tell apart:
//   expired  - DOB has older permits for the BBL, none active: render the
//              parcel with its history, noindex, keep shared links working.
//   none     - DOB has never had a permit for the BBL: 404.
//   error    - DB or DOB failed: caller serves the app shell with a 200
//              and noindex, never a 404, so an outage can't deindex pages.
// Results are cached at the CDN by the callers (6h fresh, 24h stale).
// ---------------------------------------------------------------------------

import { sql } from './db.js';
import { historyWindowStart, inHistoryWindow } from './historyWindow.js';
import { nycToday } from './nycDate.js';
import { isPermitActive } from '../src/services/permitStatus.js';
import type { RawPermitRow } from '../src/types/index.js';

const DOB_NOW_URL = 'https://data.cityofnewyork.us/resource/rbx6-tga4.json';
/** DOB NOW lookups ran 2 to 4.4 s on Dec 9; 4 s timed out often enough to
 *  turn unknown BBLs into 200s (the outage path). */
const DOB_TIMEOUT_MS = 8_000;
/** Cap on history rows pulled live per parcel. The largest had 822 past the
 *  2-year window in December 2026, so "N past permits" counts them all. */
const DOB_HISTORY_LIMIT = 1000;

export type ParcelLookup =
  | { kind: 'active'; rows: RawPermitRow[] }
  | { kind: 'recent'; rows: RawPermitRow[] }
  | { kind: 'expired'; rows: RawPermitRow[] }
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'error'; reason: string };

/**
 * Permits older than the table's 2-year window, read live from DOB, shown
 * under the table's history on the sheet (story 23). Throws on failure; the
 * page then shows the table's 2 years and stays indexed.
 */
export async function fetchOlderDobRows(bbl: string, now: Date = new Date()): Promise<RawPermitRow[]> {
  return fetchDobRowsForBbl(bbl, historyWindowStart(nycToday(now)));
}

/** Table rows for one BBL: active if any permit is active today, else recent. */
export function classifyDbRows(rows: RawPermitRow[], now: Date = new Date()): 'active' | 'recent' {
  return rows.some((r) => isPermitActive(r.permit_status ?? '', r.expired_date, now))
    ? 'active'
    : 'recent';
}

/**
 * Whether /parcel/{bbl} is indexed (story 23): it has an active permit, or a
 * permit issued in the 2-year window. A row can outlive the window by a day
 * (it left it after the last sync), so this checks the dates, not the kind.
 */
export function isIndexable(result: ParcelLookup, now: Date = new Date()): boolean {
  if (result.kind === 'active') return true;
  if (result.kind !== 'recent') return false;
  const today = nycToday(now);
  return result.rows.some((r) => inHistoryWindow(r.issued_date, today));
}

/** NYC BBL: borough digit 1-5, 5-digit block, 4-digit lot. */
export function isValidBbl(bbl: string): boolean {
  return /^[1-5]\d{9}$/.test(bbl);
}

export async function getDbRowsForBbl(bbl: string): Promise<RawPermitRow[]> {
  const rows = await sql`
    SELECT
      borough, community_board, council_district, census_tract, nta,
      bin, bbl, house_no, street_name,
      job_filing_number, job_doc_number, tracking_number, sequence_number,
      work_permit, work_permit_type, permit_status, filing_reason,
      work_type, work_on_floor, job_description, estimated_job_cost,
      approved_date, issued_date, expired_date, latitude, longitude,
      synced_at::text AS synced_at
    FROM permits
    WHERE bbl = ${bbl}
    -- Most recent first, as DOB returns them. The sync loads pages in
    -- parallel (story 23), so row ids no longer follow issue dates.
    ORDER BY issued_date DESC NULLS LAST, id
  `;
  return rows as RawPermitRow[];
}

/**
 * The nightly summary for a BBL in the permits table (story 25), or null if
 * there is none yet or the table can't be read. Callers fall back to
 * summarizing the rows themselves with the same function.
 */
export async function getStoredSummary(bbl: string): Promise<string | null> {
  try {
    const rows = await sql`SELECT summary FROM parcel_summaries WHERE bbl = ${bbl}`;
    return (rows[0]?.summary as string | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * DOB NOW permits for a BBL, most recent first. Throws on failure.
 * `before`: only permits issued before that day, or never issued: the older
 * history the permits table doesn't hold (story 23).
 */
export async function fetchDobRowsForBbl(bbl: string, before?: string): Promise<RawPermitRow[]> {
  if (!isValidBbl(bbl)) throw new Error(`Invalid BBL ${bbl}`);
  if (before !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(before)) throw new Error(`Invalid date ${before}`);
  const url = new URL(DOB_NOW_URL);
  url.searchParams.set(
    '$where',
    before ? `bbl='${bbl}' AND (issued_date < '${before}' OR issued_date IS NULL)` : `bbl='${bbl}'`,
  );
  url.searchParams.set('$order', 'issued_date DESC');
  url.searchParams.set('$limit', String(DOB_HISTORY_LIMIT));

  const token = process.env.SOCRATA_APP_TOKEN;
  const get = (withToken: boolean) =>
    fetch(url, {
      headers: {
        Accept: 'application/json',
        ...(withToken && token ? { 'X-App-Token': token } : {}),
      },
      signal: AbortSignal.timeout(DOB_TIMEOUT_MS),
    });

  let res = await get(true);
  // Socrata answers 401/403 to an invalid app token, even though the same
  // request without a token works. That turned every expired-only parcel
  // into an "outage" from Dec 10, 2026 (story 17). Retry once without it.
  if (token && (res.status === 401 || res.status === 403)) {
    console.warn(`[parcelData] SOCRATA_APP_TOKEN rejected (${res.status}); retrying without it`);
    res = await get(false);
  }
  if (!res.ok) throw new Error(`DOB NOW ${res.status} ${res.statusText}`);
  const rows = (await res.json()) as RawPermitRow[];
  if (!Array.isArray(rows)) throw new Error('DOB NOW returned a non-array body');
  // DOB NOW publishes the cost as `estimated_job_costs`; our table (and the
  // client) use `estimated_job_cost`.
  return rows.map((r) =>
    r.estimated_job_cost === undefined && r.estimated_job_costs !== undefined
      ? { ...r, estimated_job_cost: r.estimated_job_costs }
      : r,
  );
}

export async function lookupParcelRows(bbl: string): Promise<ParcelLookup> {
  if (!isValidBbl(bbl)) return { kind: 'invalid' };

  let dbRows: RawPermitRow[];
  try {
    dbRows = await getDbRowsForBbl(bbl);
  } catch (err) {
    console.error('[parcelData] db lookup failed for', bbl, err);
    return { kind: 'error', reason: 'db' };
  }
  if (dbRows.length > 0) return { kind: classifyDbRows(dbRows), rows: dbRows };

  try {
    const dobRows = await fetchDobRowsForBbl(bbl);
    return dobRows.length > 0
      ? { kind: 'expired', rows: dobRows }
      : { kind: 'none' };
  } catch (err) {
    console.error('[parcelData] DOB fallback failed for', bbl, err);
    return { kind: 'error', reason: 'dob' };
  }
}
