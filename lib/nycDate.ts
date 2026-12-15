// ---------------------------------------------------------------------------
// nycDate.ts
// Today's date in New York, as YYYY-MM-DD. DOB dates are New York calendar
// days, so "is this permit still valid" must be judged against New York's
// date, not UTC's (UTC flips at 7 PM New York time, 8 PM in summer).
// Shared by the client (permitStatus) and the API (map points, sitemap).
// ---------------------------------------------------------------------------

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function nycToday(now: Date = new Date()): string {
  return fmt.format(now);
}
