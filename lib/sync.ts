// ---------------------------------------------------------------------------
// lib/sync.ts
// Pure function that pulls permits from DOB NOW and atomically replaces the
// contents of the `permits` table.
//
// What the table holds (story 23): every active permit, plus every permit
// issued in the last HISTORY_YEARS years, active or not:
//   (permit_status = 'Permit Issued'
//     AND (expired_date IS NULL OR expired_date >= today))
//   OR issued_date >= today minus 2 years           (today: New York's date)
// Readers that mean "active" filter on status and expiry themselves. Because
// the table is rebuilt whole every night, the first sync after this change
// loaded the two years already past (the one-time backfill).
//
// Permits with an empty BBL get one built from their borough, block and lot,
// after the rest are in staging (story 36, see lib/missingBbl.ts).
//
// Pagination: 10 000 rows per request, FETCH_CONCURRENCY requests at a time.
// Each page goes straight into staging, so the function never holds the
// whole download (~340 000 rows, ~430 MB of JSON, in December 2026).
//
// Completeness: before fetching we ask DOB NOW how many rows match the same
// filter. The fetched set must match that count (within a small tolerance
// for rows changing mid-fetch) or the sync aborts and the live table stays
// untouched.
//
// Staging + swap: rows load into permits_staging, which is validated, then
// swapped in for permits by renaming both tables inside one short
// transaction. The live table is never truncated and never empty; readers
// see the old snapshot until the swap commits, then the new one.
// ---------------------------------------------------------------------------

import type { PoolClient } from '@neondatabase/serverless';
import { getPool } from './db.js';
import { withJobCost } from './dobCost.js';
import { historyWindowStart } from './historyWindow.js';
import { syncJobFilings, type JobFilingsResult } from './jobFilings.js';
import { fillMissingBbls, type PlacedRow } from './missingBbl.js';
import { nycToday } from './nycDate.js';
import { jobNumberOf } from '../src/services/projects.js';
import { updateSummaries, type SummariesResult, type SummaryRow } from './summaries.js';

const DOB_NOW_URL = 'https://data.cityofnewyork.us/resource/rbx6-tga4.json';
/** Rows per request. Small pages keep each download short, so a dropped
 *  connection costs one quick retry instead of a 25 MB re-download. */
const FETCH_PAGE_SIZE = 10_000;
/** Pages downloaded and inserted at once. One page took 2 to 7 s from DOB in
 *  December 2026; one at a time, ~35 pages ran past the 300 s limit. */
const FETCH_CONCURRENCY = 4;
const INSERT_BATCH_SIZE = 500; // 500 × 26 cols = 13 000 placeholders, well under 65 535 PG limit
/** Fetched rows may differ from DOB's count by this much (rows change mid-fetch). */
const COUNT_TOLERANCE = 0.01;
/** Hard floor: never swap in fewer rows than this, whatever DOB reports.
 *  December 2026: ~110 000 active permits, ~342 000 with the 2-year window. */
const MIN_ROWS = 200_000;
/** Waits before each retry of a DOB request that failed with a 5xx or a network error. */
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];
/** Per-request ceiling; generous for a 10K-row page on a slow link. */
const REQUEST_TIMEOUT_MS = 90_000;

export interface SyncOptions {
  /** Load and check staging, report timings, then drop it. Live table untouched. */
  dryRun?: boolean;
}

export interface SyncResult {
  dryRun: boolean;
  rowsSynced: number;
  rowsExpected: number;
  pagesFetched: number;
  durationMs: number;
  /** Time to download and load staging. */
  loadMs: number;
  /** Story 36: permits whose BBL was empty, their lots, and those new to the app. */
  filledBbls: { permits: number; lots: number; newLots: number };
  /** Story 25: one-line summaries; null if that step failed (non-fatal). */
  summaries: SummariesResult | null;
  /** Story 29: job filings; null if that step failed (non-fatal). */
  filings: JobFilingsResult | null;
}

interface DobNowRow {
  borough?: string;
  community_board?: string;
  council_district?: string;
  census_tract?: string;
  nta?: string;
  bin?: string;
  bbl?: string;
  /** Only to build an empty BBL (story 36); not stored. */
  block?: string;
  lot?: string;
  house_no?: string;
  street_name?: string;
  job_filing_number?: string;
  job_doc_number?: string;
  tracking_number?: string;
  sequence_number?: string;
  work_permit?: string;
  work_permit_type?: string;
  permit_status?: string;
  filing_reason?: string;
  work_type?: string;
  work_on_floor?: string;
  job_description?: string;
  estimated_job_cost?: string;
  /** DOB's own name for the cost. */
  estimated_job_costs?: string;
  approved_date?: string;
  issued_date?: string;
  expired_date?: string;
  latitude?: string;
  longitude?: string;
  /** The contractor's company (story 32). */
  applicant_business_name?: string;
}

const COLUMNS = [
  'borough', 'community_board', 'council_district', 'census_tract', 'nta',
  'bin', 'bbl', 'house_no', 'street_name',
  'job_filing_number', 'job_doc_number', 'tracking_number', 'sequence_number',
  'work_permit', 'work_permit_type', 'permit_status', 'filing_reason',
  'work_type', 'work_on_floor', 'job_description', 'estimated_job_cost',
  'approved_date', 'issued_date', 'expired_date', 'latitude', 'longitude',
  'applicant_business_name',
] as const;

export async function runSync(options: SyncOptions = {}): Promise<SyncResult> {
  const startedAt = Date.now();

  const where = syncWhere();
  const expected = await countPermits(where);
  const { rows, jobs, pages, filledBbls } = await fetchIntoStaging(where);
  const loadMs = Date.now() - startedAt;
  assertComplete(rows.length, expected);

  if (options.dryRun) {
    await dropStaging();
    return {
      dryRun: true,
      rowsSynced: rows.length,
      rowsExpected: expected,
      pagesFetched: pages,
      durationMs: Date.now() - startedAt,
      loadMs,
      filledBbls,
      summaries: null,
      filings: null,
    };
  }

  await swapStagingIntoLive(expected);

  // Story 25: refresh the one-line summaries of parcels whose permits
  // changed. The permits are already live, so a failure here is logged and
  // the pages fall back to summarizing at request time.
  let summaries: SummariesResult | null = null;
  try {
    summaries = await updateSummaries(rows);
  } catch (err) {
    console.warn('[sync] summaries failed:', err);
  }

  // Story 29: the filings behind those permits, for the project cards. Last,
  // so a slow DOB here can't hold up permits or summaries; on failure last
  // night's filings stay.
  let filings: JobFilingsResult | null = null;
  try {
    filings = await syncJobFilings(jobs, fetchDobJson);
  } catch (err) {
    console.warn('[sync] job filings failed:', err);
  }

  return {
    dryRun: false,
    rowsSynced: rows.length,
    rowsExpected: expected,
    pagesFetched: pages,
    durationMs: Date.now() - startedAt,
    loadMs,
    filledBbls,
    summaries,
    filings,
  };
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

/** Active permits, plus every permit issued in the history window (story 23). */
export function syncWhere(today: string = nycToday()): string {
  return (
    `(permit_status='Permit Issued' AND ` +
    `(expired_date IS NULL OR expired_date >= '${today}')) ` +
    `OR issued_date >= '${historyWindowStart(today)}'`
  );
}

function socrataHeaders(): HeadersInit {
  return process.env.SOCRATA_APP_TOKEN
    ? { 'X-App-Token': process.env.SOCRATA_APP_TOKEN }
    : {};
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET from DOB NOW, retrying 5xx responses and network failures with
 * backoff (2s, 8s, 30s). 4xx responses fail at once: retrying won't fix a
 * bad query. Returns the parsed JSON body; throws after the last attempt.
 */
async function fetchDobJson<T>(url: URL, label: string): Promise<T> {
  let lastError = '';
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      const wait = RETRY_DELAYS_MS[attempt - 1];
      console.warn(`[sync] ${label}: ${lastError}; retry ${attempt}/${RETRY_DELAYS_MS.length} in ${wait}ms`);
      await sleep(wait);
    }
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        headers: socrataHeaders(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        // Read the body inside the try: DOB can drop the connection mid
        // download ("terminated"), which must retry like any network error.
        return (await response.json()) as T;
      }
    } catch (err) {
      lastError = `network error (${err instanceof Error ? err.message : String(err)})`;
      continue;
    }
    lastError = `${response.status} ${response.statusText}`;
    if (response.status < 500) break;
  }
  throw new Error(`DOB NOW ${label} failed: ${lastError}`);
}

/** How many rows DOB NOW says match `where` right now. */
async function countPermits(where: string): Promise<number> {
  const url = new URL(DOB_NOW_URL);
  url.searchParams.set('$select', 'count(*) AS n');
  url.searchParams.set('$where', where);
  const body = await fetchDobJson<Array<{ n?: string }>>(url, 'count');
  const n = Number(body?.[0]?.n);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`DOB NOW count returned an unusable value: ${JSON.stringify(body)}`);
  }
  return n;
}

function assertComplete(fetched: number, expected: number): void {
  const drift = Math.abs(fetched - expected) / expected;
  if (fetched < MIN_ROWS || drift > COUNT_TOLERANCE) {
    throw new Error(
      `Incomplete fetch: got ${fetched} rows, DOB NOW reports ${expected} ` +
        `(min ${MIN_ROWS}, tolerance ${COUNT_TOLERANCE * 100}%). Live table untouched.`,
    );
  }
}

/** The fields the summaries need (story 25); the rest isn't kept in memory. */
function summaryRow(r: DobNowRow): SummaryRow {
  return {
    bbl: r.bbl,
    permit_status: r.permit_status,
    work_type: r.work_type,
    job_description: r.job_description,
    issued_date: r.issued_date,
    expired_date: r.expired_date,
    work_permit: r.work_permit,
    tracking_number: r.tracking_number,
    sequence_number: r.sequence_number,
  };
}

export async function fetchPage(where: string, offset: number): Promise<DobNowRow[]> {
  const url = new URL(DOB_NOW_URL);
  url.searchParams.set('$limit', String(FETCH_PAGE_SIZE));
  url.searchParams.set('$offset', String(offset));
  url.searchParams.set('$where', where);
  // :id breaks ties so offset paging can't skip or repeat rows that share
  // an issued_date.
  url.searchParams.set('$order', 'issued_date DESC, :id');
  const page = await fetchDobJson<DobNowRow[]>(url, `page at offset ${offset}`);
  if (!Array.isArray(page)) {
    throw new Error(`DOB NOW returned a non-array page at offset ${offset}`);
  }
  return page.map(withJobCost);
}

/**
 * Rebuild permits_staging with the same columns, defaults and indexes as the
 * live table, then fill it page by page as pages arrive, FETCH_CONCURRENCY at
 * a time. Runs outside any transaction: nothing reads staging, so a failure
 * here leaves the live table exactly as it was.
 */
async function fetchIntoStaging(
  where: string,
): Promise<{ rows: SummaryRow[]; jobs: Set<string>; pages: number; filledBbls: SyncResult['filledBbls'] }> {
  const pool = getPool();
  const rows: SummaryRow[] = [];
  const jobs = new Set<string>();
  const noBbl: DobNowRow[] = [];
  let filledBbls: SyncResult['filledBbls'];
  let pages = 0;
  let nextOffset = 0;
  // Set by the first short page (the end) or by any failure.
  let stop = false;

  try {
    const setup = await pool.connect();
    try {
      await setup.query('DROP TABLE IF EXISTS permits_staging');
      await setup.query('CREATE TABLE permits_staging (LIKE permits INCLUDING ALL)');
      // For live tables from before story 32.
      await setup.query('ALTER TABLE permits_staging ADD COLUMN IF NOT EXISTS applicant_business_name TEXT');
    } finally {
      setup.release();
    }

    const insert = async (client: PoolClient, batch: DobNowRow[]) => {
      for (let i = 0; i < batch.length; i += INSERT_BATCH_SIZE) {
        const { text, values } = buildBatchInsert('permits_staging', batch.slice(i, i + INSERT_BATCH_SIZE));
        await client.query(text, values);
      }
      for (const r of batch) {
        rows.push(summaryRow(r));
        const job = jobNumberOf(r.job_filing_number);
        if (job) jobs.add(job);
      }
    };

    const worker = async () => {
      const client = await pool.connect();
      try {
        while (!stop) {
          // Offsets are handed out in order, so every offset before the
          // short page has been taken by some worker when the loop stops.
          const offset = nextOffset;
          nextOffset += FETCH_PAGE_SIZE;
          const page = await fetchPage(where, offset);
          pages += 1;
          if (page.length < FETCH_PAGE_SIZE) stop = true;
          noBbl.push(...page.filter((r) => !r.bbl));
          await insert(client, page.filter((r) => r.bbl));
        }
      } catch (err) {
        stop = true;
        throw err;
      } finally {
        client.release();
      }
    };

    const results = await Promise.allSettled(
      Array.from({ length: FETCH_CONCURRENCY }, () => worker()),
    );
    const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed) throw failed.reason;

    // Story 36: last, when every permit that came with a BBL is in staging.
    const client = await pool.connect();
    try {
      const inTable = async (bbls: string[]) =>
        (await client.query(
          `SELECT bbl, house_no, street_name, bin, nta, census_tract,
                  community_board, council_district, latitude, longitude
           FROM permits_staging WHERE bbl = ANY($1)
           ORDER BY issued_date DESC NULLS LAST, id`,
          [bbls],
        )).rows as PlacedRow[];
      filledBbls = await fillMissingBbls(noBbl, inTable, fetchDobJson);
      await insert(client, noBbl);
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  return { rows, jobs, pages, filledBbls };
}

async function dropStaging(): Promise<void> {
  const pool = getPool();
  try {
    await pool.query('DROP TABLE IF EXISTS permits_staging');
  } finally {
    await pool.end();
  }
}

/**
 * Re-count staging inside the swap transaction, then rename:
 *   permits -> permits_old, permits_staging -> permits, drop permits_old.
 * Renames take a brief exclusive lock; readers wait milliseconds, never see
 * an empty or half-filled table. Index names are reset to the canonical
 * ones from db/schema.sql so the next run's LIKE copies stay stable.
 */
async function swapStagingIntoLive(expected: number): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '10s'");

    const { rows } = await client.query('SELECT count(*)::int AS n FROM permits_staging');
    assertComplete(rows[0].n as number, expected);

    await client.query('ALTER TABLE permits RENAME TO permits_old');
    await client.query('ALTER TABLE permits_staging RENAME TO permits');
    // LIKE ... INCLUDING ALL copied id's default (nextval on the old table's
    // sequence). Hand the sequence to the new table so dropping the old one
    // doesn't take it along.
    await client.query('ALTER SEQUENCE permits_id_seq OWNED BY permits.id');
    await client.query('DROP TABLE permits_old');
    await renameIndexes(client);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }

  try {
    // The swapped-in table starts with no planner statistics, which made
    // Postgres misjudge viewport queries badly (33 s instead of 0.3 s on
    // Dec 9). Gather them now instead of waiting for autovacuum. Failure
    // here is not fatal: the data is already live.
    await client.query('ANALYZE permits');
  } catch (err) {
    console.warn('[sync] ANALYZE permits failed:', err);
  } finally {
    client.release();
    await pool.end();
  }
}

/** Give the swapped-in table's indexes their schema.sql names back. */
async function renameIndexes(client: { query: (q: string) => Promise<{ rows: any[] }> }): Promise<void> {
  const { rows } = await client.query(`
    SELECT indexname, indexdef FROM pg_indexes
    WHERE schemaname = current_schema() AND tablename = 'permits'
  `);
  const wanted: Array<[RegExp, string]> = [
    [/\(bbl\)/, 'idx_permits_bbl'],
    [/\(house_no\)/, 'idx_permits_house_no'],
    [/latitude/, 'idx_permits_geo'],
    [/PRIMARY KEY|\(id\)/, 'permits_pkey'],
  ];
  for (const { indexname, indexdef } of rows) {
    const match = wanted.find(([re]) => re.test(indexdef));
    if (match && indexname !== match[1]) {
      await client.query(`ALTER INDEX "${indexname}" RENAME TO ${match[1]}`);
    }
  }
}

function buildBatchInsert(
  table: string,
  batch: DobNowRow[],
): { text: string; values: unknown[] } {
  const placeholders: string[] = [];
  const values: unknown[] = [];
  let p = 1;

  for (const row of batch) {
    const rowPlaceholders = COLUMNS.map(() => `$${p++}`).join(', ');
    placeholders.push(`(${rowPlaceholders})`);
    for (const col of COLUMNS) {
      values.push(row[col] ?? null);
    }
  }

  const text =
    `INSERT INTO ${table} (${COLUMNS.join(', ')}) VALUES ${placeholders.join(', ')}`;
  return { text, values };
}
