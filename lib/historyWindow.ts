// ---------------------------------------------------------------------------
// lib/historyWindow.ts (story 23)
// The permits table holds active permits plus every permit issued in the
// last HISTORY_YEARS years. Parcels with a permit in that window are indexed
// and listed in the sitemap even when nothing is active.
// Shared by the sync (what to load), the parcel lookup (what to index) and
// the sitemap (what to list), so all three agree.
// ---------------------------------------------------------------------------

export const HISTORY_YEARS = 2;

/** First day of the window, YYYY-MM-DD: the same calendar day HISTORY_YEARS ago. */
export function historyWindowStart(today: string): string {
  const y = Number(today.slice(0, 4)) - HISTORY_YEARS;
  const md = today.slice(5, 10);
  // Feb 29 has no match in most years; Feb 28 keeps the window a little wider.
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return `${y}-${md === '02-29' && !leap ? '02-28' : md}`;
}

/** True when a DOB date (YYYY-MM-DD...) falls on or after the window's first day. */
export function inHistoryWindow(date: string | null | undefined, today: string): boolean {
  const day = (date ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= historyWindowStart(today);
}
