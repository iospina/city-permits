// ---------------------------------------------------------------------------
// lib/sync.ts
// Pure function that pulls all currently active permits from DOB NOW and
// atomically replaces the contents of the `permits` table.
//
// "Currently active" matches City Permits' product definition exactly:
//   permit_status = 'Permit Issued'
//   AND (expired_date IS NULL OR expired_date > today)
//
// Pagination: 10 000 rows per request (SoQL allows 50 000). We loop with $offset
// until we get a short page. Today's dataset is ~105 000 rows.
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

import { getPool } from './db.js';
import { updateSummaries, type SummariesResult } from './summaries.js';

const DOB_NOW_URL = 'https://data.cityofnewyork.us/resource/rbx6-tga4.json';
/** Rows per request. Small pages keep each download short, so a dropped
 *  connection costs one quick retry instead of a 25 MB re-download. */
const FETCH_PAGE_SIZE = 10_000;
const INSERT_BATCH_SIZE = 500; // 500 × 26 cols = 13 000 placeholders, well under 65 535 PG limit
/** Fetched rows may differ from DOB's count by this much (rows change mid-fetch). */
const COUNT_TOLERANCE = 0.01;
/** Hard floor: never swap in fewer rows than this, whatever DOB reports. */
const MIN_ROWS = 50_000;
/** Waits before each retry of a DOB request that failed with a 5xx or a network error. */
const RETRY_DELAYS_MS = [2_000, 8_000, 30_000];
/** Per-request ceiling; generous for a 10K-row page on a slow link. */
const REQUEST_TIMEOUT_MS = 90_000;

export interface SyncResult {
  rowsSynced: number;
  rowsExpected: number;
  pagesFetched: number;
  durationMs: number;
  /** Story 25: one-line summaries; null if that step failed (non-fatal). */
  summaries: SummariesResult | null;
}

interface DobNowRow {
  borough?: string;
  community_board?: string;
  council_district?: string;
  census_tract?: string;
  nta?: string;
  bin?: string;
  bbl?: string;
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
  approved_date?: string;
  issued_date?: string;
  expired_date?: string;
  latitude?: string;
  longitude?: string;
}

const COLUMNS = [
  'borough', 'community_board', 'council_district', 'census_tract', 'nta',
  'bin', 'bbl', 'house_no', 'street_name',
  'job_filing_number', 'job_doc_number', 'tracking_number', 'sequence_number',
  'work_permit', 'work_permit_type', 'permit_status', 'filing_reason',
  'work_type', 'work_on_floor', 'job_description', 'estimated_job_cost',
  'approved_date', 'issued_date', 'expired_date', 'latitude', 'longitude',
] as const;

export async function runSync(): Promise<SyncResult> {
  const startedAt = Date.now();

  const where = activeWhere();
  const expected = await countActivePermits(where);
  const { rows, pages } = await fetchAllActivePermits(where);
  assertComplete(rows.length, expected);

  await loadStaging(rows);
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

  return {
    rowsSynced: rows.length,
    rowsExpected: expected,
    pagesFetched: pages,
    durationMs: Date.now() - startedAt,
    summaries,
  };
}

// ---------------------------------------------------------------------------
// Fetch
// ---------------------------------------------------------------------------

function activeWhere(): string {
  const today = new Date().toISOString().slice(0, 10);
  return (
    `permit_status='Permit Issued' AND ` +
    `(expired_date IS NULL OR expired_date > '${today}')`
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
async function countActivePermits(where: string): Promise<number> {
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

async function fetchAllActivePermits(
  where: string,
): Promise<{ rows: DobNowRow[]; pages: number }> {
  const all: DobNowRow[] = [];
  let offset = 0;
  let pages = 0;

  while (true) {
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
    all.push(...page);
    pages += 1;

    if (page.length < FETCH_PAGE_SIZE) break;
    offset += FETCH_PAGE_SIZE;
  }

  return { rows: all, pages };
}

// ---------------------------------------------------------------------------
// Load staging, then swap
// ---------------------------------------------------------------------------

/**
 * Rebuild permits_staging with the same columns, defaults and indexes as the
 * live table, then fill it. Runs outside any transaction: nothing reads
 * staging, so a failure here leaves the live table exactly as it was.
 */
async function loadStaging(rows: DobNowRow[]): Promise<void> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query('DROP TABLE IF EXISTS permits_staging');
    await client.query('CREATE TABLE permits_staging (LIKE permits INCLUDING ALL)');

    for (let i = 0; i < rows.length; i += INSERT_BATCH_SIZE) {
      const batch = rows.slice(i, i + INSERT_BATCH_SIZE);
      const { text, values } = buildBatchInsert('permits_staging', batch);
      await client.query(text, values);
    }
  } finally {
    client.release();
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
