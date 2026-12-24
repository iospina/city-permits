// ---------------------------------------------------------------------------
// lib/jobFilings.ts (story 29)
// One row per DOB NOW job (w9ak-ipjd): its initial filing (I1), plus the
// earliest first_permit_date across all of the job's filings.
//
// Nightly sync: only jobs referenced by permits in the table. DOB can't
// filter by our list, so we page through every I1 (~581,000 in December
// 2026) and keep the referenced ones. That covers past permits too (story 30),
// but not jobs whose permits are all older than the table's 2 years: those
// are read live from DOB, with the older permits themselves. Loads into staging, is checked, then
// swapped in by renaming, like permits. Story 45 (registered, no permit yet)
// will need this widened to jobs that have no permit.
//
// Reads: the table; if it can't be read (before its first sync, or an
// outage), DOB live. If that fails too, the sheet shows permits with no card.
// ---------------------------------------------------------------------------

import { getPool, sql } from './db.js';
import { jobNumberOf } from '../src/services/projects.js';
import { isPermitActive } from '../src/services/permitStatus.js';
import type { JobFiling, RawPermitRow } from '../src/types/index.js';

const FILINGS_URL = 'https://data.cityofnewyork.us/resource/w9ak-ipjd.json';
const PAGE_SIZE = 25_000;
const FIRST_PERMIT_PAGE_SIZE = 50_000;
const CONCURRENCY = 4;
const INSERT_BATCH = 500;
/** 99.6% of active permits had a filing in December 2026. Under this share of
 *  the referenced jobs, something is wrong: keep last night's table. */
const MIN_MATCH = 0.9;

const LIVE_TIMEOUT_MS = 6_000;
const LIVE_JOBS_PER_REQUEST = 50;
/** The largest parcel's older permits had 529 jobs in December 2026. */
const LIVE_MAX_JOBS = 600;

const COLUMNS = [
  'job_number', 'filing_status', 'job_type', 'building_type',
  'existing_stories', 'proposed_stories', 'proposed_height',
  'existing_units', 'proposed_units', 'floor_area', 'job_description',
  'filing_date', 'approved_date', 'first_permit_date', 'signoff_date', 'cost',
] as const satisfies ReadonlyArray<keyof JobFiling>;

export const JOB_FILINGS_DDL = `
  CREATE TABLE IF NOT EXISTS job_filings (
    job_number         TEXT PRIMARY KEY,
    filing_status      TEXT,
    job_type           TEXT,
    building_type      TEXT,
    existing_stories   TEXT,
    proposed_stories   TEXT,
    proposed_height    TEXT,
    existing_units     TEXT,
    proposed_units     TEXT,
    floor_area         TEXT,
    job_description    TEXT,
    filing_date        TEXT,
    approved_date      TEXT,
    first_permit_date  TEXT,
    signoff_date       TEXT,
    cost               TEXT,
    synced_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

/** For tables created before the cost (December 24, 2026). */
const ADD_COST = 'ALTER TABLE job_filings ADD COLUMN IF NOT EXISTS cost TEXT';

/** A filing as DOB returns it. */
type RawFiling = Record<string, string | undefined>;

const SELECT = [
  'job_filing_number', 'filing_status', 'job_type', 'building_type',
  'existing_stories', 'proposed_no_of_stories', 'proposed_height',
  'existing_dwelling_units', 'proposed_dwelling_units',
  'total_construction_floor_area', 'job_description',
  'filing_date', 'approved_date', 'first_permit_date', 'signoff_date', 'initial_cost',
].join(',');

const isInitial = (jobFilingNumber: string | undefined) => /-I1$/.test(jobFilingNumber ?? '');

function toJobFiling(r: RawFiling): JobFiling {
  return {
    job_number: jobNumberOf(r.job_filing_number),
    filing_status: r.filing_status ?? null,
    job_type: r.job_type ?? null,
    building_type: r.building_type ?? null,
    existing_stories: r.existing_stories ?? null,
    proposed_stories: r.proposed_no_of_stories ?? null,
    proposed_height: r.proposed_height ?? null,
    existing_units: r.existing_dwelling_units ?? null,
    proposed_units: r.proposed_dwelling_units ?? null,
    floor_area: r.total_construction_floor_area ?? null,
    job_description: r.job_description ?? null,
    filing_date: r.filing_date ?? null,
    approved_date: r.approved_date ?? null,
    first_permit_date: r.first_permit_date ?? null,
    signoff_date: r.signoff_date ?? null,
    cost: jobCost(r.initial_cost, []),
  };
}

/**
 * A job's estimated cost. DOB asks for it once per filing and copies it onto
 * every permit under that filing, so permits are never added up. main: the
 * initial filing's; others: those of the job's other filings with a permit.
 * They add up unless one has no amount or two are the same, which can be the
 * same work twice: then it is the initial filing's alone.
 */
export function jobCost(main: string | null | undefined, others: Array<string | null | undefined>): string | null {
  const [first, ...rest] = [main, ...others].map((c) => Number(c) || 0);
  if (first <= 0) return null;
  const all = [first, ...rest];
  const clear = all.every((c) => c > 0) && new Set(all).size === all.length;
  return String(Math.round(clear ? all.reduce((a, b) => a + b, 0) : first));
}

function earlier(a: string | null | undefined, b: string | null | undefined): string | null {
  if (!a || !b) return a || b || null;
  return a <= b ? a : b;
}

/** One row per job out of any mix of its filings. Jobs with no I1 are left out. */
export function collapseFilings(rows: RawFiling[]): JobFiling[] {
  const first = new Map<string, string | null>();
  const others = new Map<string, Array<string | undefined>>();
  for (const r of rows) {
    const job = jobNumberOf(r.job_filing_number);
    first.set(job, earlier(first.get(job), r.first_permit_date));
    if (r.first_permit_date && !isInitial(r.job_filing_number)) others.set(job, [...(others.get(job) ?? []), r.initial_cost]);
  }
  return rows
    .filter((r) => isInitial(r.job_filing_number))
    .map((r) => {
      const f = toJobFiling(r);
      return {
        ...f,
        first_permit_date: first.get(f.job_number) ?? null,
        cost: jobCost(r.initial_cost, others.get(f.job_number) ?? []),
      };
    });
}

// ---------------------------------------------------------------------------
// Nightly sync
// ---------------------------------------------------------------------------

export type FetchJson = <T>(url: URL, label: string) => Promise<T>;

export interface JobFilingsResult {
  /** Jobs referenced by permits in the table. */
  jobs: number;
  /** Of those, jobs with an initial filing in DOB's dataset. */
  stored: number;
  durationMs: number;
}

/** Page through a query, CONCURRENCY requests at a time. */
async function eachPage(
  fetchJson: FetchJson,
  label: string,
  pageSize: number,
  params: Record<string, string>,
  onPage: (rows: RawFiling[]) => Promise<void> | void,
): Promise<void> {
  let nextOffset = 0;
  let stop = false;
  const worker = async () => {
    try {
      while (!stop) {
        const offset = nextOffset;
        nextOffset += pageSize;
        const url = new URL(FILINGS_URL);
        for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
        url.searchParams.set('$order', ':id');
        url.searchParams.set('$limit', String(pageSize));
        url.searchParams.set('$offset', String(offset));
        const rows = await fetchJson<RawFiling[]>(url, `${label} at offset ${offset}`);
        if (!Array.isArray(rows)) throw new Error(`DOB NOW returned a non-array for ${label}`);
        if (rows.length < pageSize) stop = true;
        await onPage(rows);
      }
    } catch (err) {
      stop = true;
      throw err;
    }
  };
  const results = await Promise.allSettled(Array.from({ length: CONCURRENCY }, worker));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

export async function syncJobFilings(jobs: Set<string>, fetchJson: FetchJson): Promise<JobFilingsResult> {
  const startedAt = Date.now();
  const filings = new Map<string, JobFiling>();
  const mainCost = new Map<string, string | undefined>();
  const otherCosts = new Map<string, Array<string | undefined>>();
  await eachPage(
    fetchJson, 'initial filings', PAGE_SIZE,
    { $select: SELECT, $where: "job_filing_number like '%-I1'" },
    (rows) => {
      for (const r of rows) {
        const job = jobNumberOf(r.job_filing_number);
        if (!jobs.has(job)) continue;
        filings.set(job, toJobFiling(r));
        mainCost.set(job, r.initial_cost);
      }
    },
  );
  if (jobs.size === 0 || filings.size / jobs.size < MIN_MATCH) {
    throw new Error(`Incomplete filings: ${filings.size} of ${jobs.size} jobs. job_filings untouched.`);
  }

  // First permits issued under the job's other filings, and their costs.
  await eachPage(
    fetchJson, 'first permits', FIRST_PERMIT_PAGE_SIZE,
    {
      $select: 'job_filing_number,first_permit_date,initial_cost',
      $where: "first_permit_date IS NOT NULL AND NOT job_filing_number like '%-I1'",
    },
    (rows) => {
      for (const r of rows) {
        const job = jobNumberOf(r.job_filing_number);
        const f = filings.get(job);
        if (!f) continue;
        f.first_permit_date = earlier(f.first_permit_date, r.first_permit_date);
        otherCosts.set(job, [...(otherCosts.get(job) ?? []), r.initial_cost]);
      }
    },
  );
  for (const [job, costs] of otherCosts) filings.get(job)!.cost = jobCost(mainCost.get(job), costs);

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query(JOB_FILINGS_DDL);
    await client.query(ADD_COST);
    await client.query('DROP TABLE IF EXISTS job_filings_staging');
    await client.query('CREATE TABLE job_filings_staging (LIKE job_filings INCLUDING ALL)');
    const all = [...filings.values()];
    for (let i = 0; i < all.length; i += INSERT_BATCH) {
      const batch = all.slice(i, i + INSERT_BATCH);
      let p = 1;
      const tuples = batch.map(() => `(${COLUMNS.map(() => `$${p++}`).join(', ')})`).join(', ');
      await client.query(
        `INSERT INTO job_filings_staging (${COLUMNS.join(', ')}) VALUES ${tuples}`,
        batch.flatMap((f) => COLUMNS.map((c) => f[c])),
      );
    }

    await client.query('BEGIN');
    try {
      await client.query("SET LOCAL lock_timeout = '10s'");
      await client.query('DROP TABLE job_filings');
      await client.query('ALTER TABLE job_filings_staging RENAME TO job_filings');
      await client.query('ALTER INDEX job_filings_staging_pkey RENAME TO job_filings_pkey');
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
    await client.query('ANALYZE job_filings');
  } finally {
    client.release();
    await pool.end();
  }
  return { jobs: jobs.size, stored: filings.size, durationMs: Date.now() - startedAt };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function fetchLive(jobs: string[]): Promise<JobFiling[]> {
  if (jobs.length > LIVE_MAX_JOBS) throw new Error(`${jobs.length} jobs is too many to read live`);
  const chunks: string[][] = [];
  for (let i = 0; i < jobs.length; i += LIVE_JOBS_PER_REQUEST) chunks.push(jobs.slice(i, i + LIVE_JOBS_PER_REQUEST));
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      const url = new URL(FILINGS_URL);
      url.searchParams.set('$select', SELECT);
      url.searchParams.set('$where', chunk.map((j) => `starts_with(job_filing_number, '${j}-')`).join(' OR '));
      url.searchParams.set('$limit', '5000');
      const res = await fetch(url, { signal: AbortSignal.timeout(LIVE_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`DOB NOW filings ${res.status}`);
      return (await res.json()) as RawFiling[];
    }),
  );
  return collapseFilings(pages.flat());
}

/**
 * Filings for these jobs. Throws only when both the table and DOB fail.
 * liveForMissing: also ask DOB for jobs the table doesn't have, for permits
 * from before the table's window (story 30).
 */
export async function getJobFilings(
  jobs: string[],
  { liveForMissing = false }: { liveForMissing?: boolean } = {},
): Promise<JobFiling[]> {
  const valid = [...new Set(jobs)].filter((j) => /^[A-Z0-9]+$/i.test(j));
  if (valid.length === 0) return [];
  let found: JobFiling[];
  try {
    const rows = await sql`
      SELECT *
      FROM job_filings
      WHERE job_number = ANY(${valid})
    `;
    // * and not the list: the cost column arrives with the first sync that has it.
    found = rows.map((r) => Object.fromEntries(COLUMNS.map((c) => [c, r[c] ?? null])) as unknown as JobFiling);
  } catch (err) {
    console.warn('[jobFilings] table read failed; asking DOB:', err instanceof Error ? err.message : err);
    // Callers put active jobs first, so a very large parcel keeps its cards.
    return fetchLive(valid.slice(0, LIVE_MAX_JOBS));
  }
  if (!liveForMissing) return found;
  const have = new Set(found.map((f) => f.job_number));
  const missing = valid.filter((j) => !have.has(j));
  return missing.length ? [...found, ...(await fetchLive(missing.slice(0, LIVE_MAX_JOBS)))] : found;
}

/**
 * Put each job's filing on its first permit row, so the API keeps returning
 * plain permit rows and the client and the server build the same projects
 * from them.
 */
export function attachFilings(rows: RawPermitRow[], filings: JobFiling[]): RawPermitRow[] {
  const byJob = new Map(filings.map((f) => [f.job_number, f]));
  return rows.map((r) => {
    const job = jobNumberOf(r.job_filing_number);
    const filing = byJob.get(job);
    if (!filing) return r;
    byJob.delete(job);
    return { ...r, job_filing: filing };
  });
}

/**
 * Rows with their filings. ok is false when the filings couldn't be read.
 * liveForMissing: see getJobFilings.
 */
export async function withFilings(
  rows: RawPermitRow[],
  opts: { liveForMissing?: boolean } = {},
): Promise<{ rows: RawPermitRow[]; ok: boolean }> {
  const active = (r: RawPermitRow) => isPermitActive(r.permit_status ?? '', r.expired_date);
  const jobs = [...rows.filter(active), ...rows.filter((r) => !active(r))].map((r) => jobNumberOf(r.job_filing_number));
  try {
    return { rows: attachFilings(rows, await getJobFilings(jobs, opts)), ok: true };
  } catch (err) {
    console.error('[jobFilings] no filings:', err instanceof Error ? err.message : err);
    return { rows, ok: false };
  }
}
