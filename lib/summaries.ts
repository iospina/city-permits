// ---------------------------------------------------------------------------
// lib/summaries.ts (story 25)
// After each nightly sync, store a one-line summary per BBL with a hash of
// its permits and its summary. A BBL whose hash didn't change keeps its row
// as is; BBLs that left the table are removed (their pages summarize their
// history at request time, with the same function).
// Story 23: the table keeps permits after they expire, so the same permits
// can need a new summary ("Permits run through" becomes "ran through").
// Every summary is recomputed each night and is part of the hash.
// ---------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { getPool } from './db.js';
import { permitsFingerprint, summarizeParcel } from '../src/services/parcelSummary.js';
import type { Parcel, Permit } from '../src/types/index.js';

export interface SummaryRow {
  bbl?: string;
  permit_status?: string;
  work_type?: string;
  job_description?: string;
  issued_date?: string;
  sequence_number?: string;
  expired_date?: string;
  work_permit?: string;
  tracking_number?: string;
}

const UPSERT_BATCH = 500;

export const SUMMARIES_DDL = `
  CREATE TABLE IF NOT EXISTS parcel_summaries (
    bbl           TEXT PRIMARY KEY,
    permits_hash  TEXT NOT NULL,
    summary       TEXT NOT NULL,
    generated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`;

/** The minimal parcel summarizeParcel needs, built from raw rows. */
export function parcelForSummary(rows: SummaryRow[]): Parcel {
  const permits = rows.map(
    (r) =>
      ({
        workPermit: r.work_permit ?? '',
        trackingNumber: r.tracking_number ?? '',
        sequenceNumber: Number(r.sequence_number) || 0,
        permitStatus: r.permit_status ?? '',
        workType: r.work_type ?? '',
        jobDescription: r.job_description ?? '',
        issuedDate: r.issued_date ?? '',
        expiredDate: r.expired_date ?? '',
      }) as Permit,
  );
  return { activePermits: permits, permitHistory: [] } as unknown as Parcel;
}

/** Bump when the summary wording changes, so the next sync rewrites every row. */
export const SUMMARY_VERSION = 3;

export function hashPermits(parcel: Parcel, summary: string = ''): string {
  return createHash('sha1')
    .update(`v${SUMMARY_VERSION}\n${permitsFingerprint(parcel)}\n${summary}`)
    .digest('hex');
}

export interface SummariesResult {
  parcels: number;
  regenerated: number;
  removed: number;
}

export async function updateSummaries(rows: SummaryRow[], now: Date = new Date()): Promise<SummariesResult> {
  const byBbl = new Map<string, SummaryRow[]>();
  for (const r of rows) {
    if (!r.bbl) continue;
    const list = byBbl.get(r.bbl);
    if (list) list.push(r);
    else byBbl.set(r.bbl, [r]);
  }

  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query(SUMMARIES_DDL);
    const { rows: existing } = await client.query('SELECT bbl, permits_hash FROM parcel_summaries');
    const known = new Map<string, string>(existing.map((e: any) => [e.bbl, e.permits_hash]));

    const changed: Array<[string, string, string]> = [];
    for (const [bbl, list] of byBbl) {
      const parcel = parcelForSummary(list);
      const summary = summarizeParcel(parcel, now);
      if (!summary) continue;
      const hash = hashPermits(parcel, summary);
      if (known.get(bbl) === hash) continue;
      changed.push([bbl, hash, summary]);
    }

    for (let i = 0; i < changed.length; i += UPSERT_BATCH) {
      const batch = changed.slice(i, i + UPSERT_BATCH);
      const values = batch.map((_, j) => `($${j * 3 + 1}, $${j * 3 + 2}, $${j * 3 + 3}, NOW())`).join(', ');
      await client.query(
        `INSERT INTO parcel_summaries (bbl, permits_hash, summary, generated_at) VALUES ${values}
         ON CONFLICT (bbl) DO UPDATE SET permits_hash = EXCLUDED.permits_hash,
           summary = EXCLUDED.summary, generated_at = EXCLUDED.generated_at`,
        batch.flat(),
      );
    }

    const gone = [...known.keys()].filter((bbl) => !byBbl.has(bbl));
    for (let i = 0; i < gone.length; i += 5000) {
      await client.query('DELETE FROM parcel_summaries WHERE bbl = ANY($1)', [gone.slice(i, i + 5000)]);
    }

    return { parcels: byBbl.size, regenerated: changed.length, removed: gone.length };
  } finally {
    client.release();
    await pool.end();
  }
}
