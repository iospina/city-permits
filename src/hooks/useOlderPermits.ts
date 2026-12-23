// ---------------------------------------------------------------------------
// useOlderPermits (story 23)
// The permits table holds the last 2 years, which is what the page indexes
// and summarizes. Older permits still matter (a buyer wants a building's
// whole history), so the sheet asks DOB for them after it opens and shows
// them under the table's history. If DOB fails, the sheet keeps the 2 years.
// Parcels read entirely from DOB (nothing in the window) already have their
// full history and skip the request.
// ---------------------------------------------------------------------------

import { useEffect, useState } from 'react';
import type { JobFiling, Parcel, Permit, RawPermitRow } from '../types';
import { fetchOlderPermitRows } from '../services/dataService';
import { groupRowsIntoParcels } from '../services/parcelGrouping';
import { inHistoryWindow } from '../../lib/historyWindow';
import { nycToday } from '../../lib/nycDate';

/** Whether this parcel's permits came from the table (so older ones are missing). */
export function needsOlderPermits(parcel: Parcel, now: Date = new Date()): boolean {
  if (parcel.summaryOnly) return false;
  if (parcel.activePermits.length > 0) return true;
  const today = nycToday(now);
  return parcel.permitHistory.some((p) => inHistoryWindow(p.issuedDate, today));
}

const permitKey = (p: Permit) => `${p.workPermit}|${p.trackingNumber}|${p.issuedDate}|${p.expiredDate}`;

/** Older permits not already on the sheet, most recent first. */
export function olderPermitsFrom(rows: RawPermitRow[], parcel: Parcel): Permit[] {
  const fetched = groupRowsIntoParcels(rows)[0];
  if (!fetched) return [];
  const shown = new Set([...parcel.activePermits, ...parcel.permitHistory].map(permitKey));
  return [...fetched.activePermits, ...fetched.permitHistory].filter((p) => !shown.has(permitKey(p)));
}

export interface OlderPermits {
  permits: Permit[];
  /** Their jobs' filings, for the project cards (story 30). */
  filings: JobFiling[];
}

const NONE: OlderPermits = { permits: [], filings: [] };

export function useOlderPermits(parcel: Parcel): OlderPermits {
  const [older, setOlder] = useState<OlderPermits & { bbl: string }>({ bbl: '', ...NONE });
  const wanted = needsOlderPermits(parcel);

  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    fetchOlderPermitRows(parcel.bbl)
      .then((rows) => {
        if (cancelled) return;
        const filings = rows.map((r) => r.job_filing).filter((f): f is JobFiling => Boolean(f));
        setOlder({ bbl: parcel.bbl, permits: olderPermitsFrom(rows, parcel), filings });
      })
      .catch((err) => console.warn('[useOlderPermits]', err));
    return () => {
      cancelled = true;
    };
    // Once per parcel opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcel.bbl, wanted]);

  return older.bbl === parcel.bbl ? older : NONE;
}
