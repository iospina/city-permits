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
// Empty array for an unknown or invalid BBL. 503 when the DOB NOW lookup
// fails, so the client can tell an outage from an unknown BBL.
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { lookupParcelRows } from '../../lib/parcelData.js';

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  const bbl = String(req.query.bbl ?? '').trim();
  if (!bbl) {
    return res.status(400).json({ error: 'Missing bbl parameter' });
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

  res.setHeader(
    'Cache-Control',
    'public, s-maxage=21600, stale-while-revalidate=86400',
  );
  const rows =
    result.kind === 'active' || result.kind === 'recent' || result.kind === 'expired'
      ? result.rows
      : [];
  return res.status(200).json(rows);
}
