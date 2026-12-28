// ---------------------------------------------------------------------------
// GET /api/parcels/[bbl]
// Returns every permit row at a single BBL. Used for cold-start hydration
// of /parcel/{bbl} share links, back/forward and alias search, without
// paying for the full citywide fetch.
//
// Returns: an array of RawPermitRow-shaped objects. Rows come from our
// permits table (active permits and the last 2 years, story 23). When the
// BBL has none, the shared lookup falls back to
// DOB NOW live so a parcel whose permits all expired still shows its
// history (same data the server-rendered /parcel/{bbl} page uses).
// Stories 29 and 30: each job's filing rides on its first permit row
// (job_filing), for the project cards of active and past permits.
// ?older=1 returns only the permits older than the table's 2-year window,
// read live from DOB (story 23); 503 if DOB fails.
// Empty array for an unknown or invalid BBL. 503 when the DOB NOW lookup
// fails, so the client can tell an outage from an unknown BBL.
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { withFilings } from '../../lib/jobFilings.js';
import { fetchOlderDobRows, isValidBbl, lookupParcelRows } from '../../lib/parcelData.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  const bbl = String(req.query.bbl ?? '').trim();
  if (!bbl) {
    return res.status(400).json({ error: 'Missing bbl parameter' });
  }

  // ?older=1 (story 23): permits from before the table's 2-year window,
  // read live from DOB, for the sheet to show under the table's history.
  if (req.query.older === '1') {
    if (!isValidBbl(bbl)) return res.status(200).json([]);
    try {
      const { rows, ok } = await withFilings(await fetchOlderDobRows(bbl), { liveForMissing: true });
      res.setHeader(
        'Cache-Control',
        ok ? 'public, s-maxage=21600, stale-while-revalidate=86400' : 'public, s-maxage=60',
      );
      return res.status(200).json(rows);
    } catch (err) {
      console.error('[parcels/bbl] older history lookup failed for', bbl, err);
      res.setHeader('Cache-Control', 'no-store');
      return res.status(503).json({ error: 'Older permit history lookup failed' });
    }
  }

  const result = await lookupParcelRows(bbl);

  if (result.kind === 'error') {
    if (result.reason === 'db') {
      return res.status(500).json({ error: 'Database lookup failed' });
    }
    // DOB fallback failed: say so, so the app keeps the parcel URL and
    // offers a retry instead of treating the BBL as unknown (story 17).
    // Never cached.
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: 'Permit history lookup failed' });
  }

  // If the filings can't be read the permits still go out, cached briefly so
  // the project cards come back soon.
  let filingsOk = true;
  let rows =
    result.kind === 'active' || result.kind === 'recent' || result.kind === 'expired'
      ? result.rows
      : [];
  if (rows.length) {
    ({ rows, ok: filingsOk } = await withFilings(rows, { liveForMissing: result.kind === 'expired' }));
  }
  res.setHeader(
    'Cache-Control',
    !filingsOk
      ? 'public, s-maxage=60'
      : rows.length
        ? 'public, s-maxage=21600, stale-while-revalidate=86400'
        : // The app says "no permits" with this (story 35): if DOB published an
          // incomplete file, don't keep saying it after they fix it.
          'public, s-maxage=600',
  );
  return res.status(200).json(rows);
}
