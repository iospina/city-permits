// ---------------------------------------------------------------------------
// permitStatus.ts
// Pure function that determines whether a permit is active.
//
// Active permit rules (story 14):
//   permitStatus === "Permit Issued"
//   AND (no expiration date, OR the expiration date is today or later in
//        New York time). A permit is valid through its whole expiration day.
//
// The API (api/parcels.ts, api/sitemap.ts) applies the same rule in SQL.
// ---------------------------------------------------------------------------

import { nycToday } from '../../lib/nycDate.js';

/**
 * Returns true when the permit should be considered "active".
 */
export function isPermitActive(
  permitStatus: string,
  expiredDate: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (permitStatus !== 'Permit Issued') {
    return false;
  }

  if (!expiredDate) {
    return true;
  }

  // DOB sends a date-only timestamp ("2026-12-15T00:00:00.000"): compare the
  // calendar day, never the instant.
  const day = expiredDate.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    return true; // treat unparseable expiry as "no expiry"
  }

  return day >= nycToday(now);
}
