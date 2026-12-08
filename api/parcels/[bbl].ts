// ---------------------------------------------------------------------------
// GET /api/parcels/[bbl]
// Returns every permit row at a single BBL. Used for cold-start hydration
// of /parcel/{bbl} share links, back/forward and alias search, without
// paying for the full citywide fetch.
//
// Returns: an array of RawPermitRow-shaped objects. Active rows come from
// our permits table. When the BBL has none, the shared lookup falls back to
// DOB NOW live so a parcel whose permits all expired still shows its
// history (same data the server-rendered /parcel/{bbl} page uses).
// Empty array for an unknown or invalid BBL.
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
    // DOB fallback failed: behave like before (no active rows), and keep
    // the CDN from holding the miss for long.
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    return res.status(200).json([]);
  }

  res.setHeader(
    'Cache-Control',
    'public, s-maxage=21600, stale-while-revalidate=86400',
  );
  const rows =
    result.kind === 'active' || result.kind === 'expired' ? result.rows : [];
  return res.status(200).json(rows);
}
