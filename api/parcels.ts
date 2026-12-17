// ---------------------------------------------------------------------------
// GET /api/parcels
// Returns one map point per parcel (BBL) whose permits fall inside the
// requested viewport box. Not the permits themselves: the map only needs a
// position, an address to match search against, and whether the parcel has
// an active permit. Full permit rows for one parcel come from
// /api/parcels/[bbl] when its sheet opens.
//
// Why: after the Dec 2026 resync (~110K rows) the citywide view returned
// every column of ~76K permits, 64 MB of JSON (7.4 MB gzipped) and ~3 s to
// first paint of data. One point per parcel is roughly 100x smaller.
//
// Point fields mirror src/services/parcelGrouping.ts so the summary parcel
// matches the full one: representative address = the house_no/street_name
// pair with the most permits at the BBL (ties alphabetical), coords from
// that pair's first row; `addrs` = every distinct sub-address (search
// matches against all doors of multi-door parcels).
//
// Query params:
//   bbox=minLng,minLat,maxLng,maxLat  — REQUIRED. Caps total area to 1° in
//                                       each dimension. Missing or malformed
//                                       bbox returns 400.
//
// History note: an earlier version of this endpoint returned the entire
// citywide payload (~93 MB raw, ~10 MB gzipped) when called without bbox.
// That branch existed for backward compatibility while the client migrated
// to viewport-aware fetching, and has been removed now that the client is
// fully on bbox. Bookmarks and share-link landings use /api/parcels/[bbl].
//
// Caching: the underlying data only changes once a day after the cron sync,
// so we can hold edge-cached responses for a full day. Vercel's edge cache
// keys on the full URL, so each unique bbox gets its own entry.
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from '../lib/db.js';
import { nycToday } from '../lib/nycDate.js';

interface Bbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

/**
 * Parse and validate `bbox=minLng,minLat,maxLng,maxLat`.
 * Returns null when missing or malformed. Caps total area to 1° in each
 * dimension — NYC fits comfortably in ~0.7° × 0.55°, so 1° rejects
 * pathological worldwide queries while still allowing any zoomed-out
 * city view.
 */
function parseBbox(raw: string | string[] | undefined): Bbox | null {
  if (!raw || Array.isArray(raw)) return null;

  const parts = raw.split(',').map((s) => Number(s));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;

  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLat >= maxLat || minLng >= maxLng) return null;
  if (maxLat - minLat > 1 || maxLng - minLng > 1) return null;

  return { minLng, minLat, maxLng, maxLat };
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  const bbox = parseBbox(req.query.bbox);
  if (!bbox) {
    return res.status(400).json({
      error:
        'bbox query parameter is required (format: minLng,minLat,maxLng,maxLat; max 1° per dimension)',
    });
  }

  // Same "active" definition as the client (isPermitActive) and the sitemap,
  // at day granularity. Dates are ISO text, so a lexical compare is exact.
  const today = nycToday(); // New York's date, not UTC's (story 14)

  try {
    const rows = await sql`
      WITH r AS (
        SELECT
          id, bbl, borough, nta,
          TRIM(COALESCE(house_no, ''))    AS h,
          TRIM(COALESCE(street_name, '')) AS s,
          latitude::double precision      AS lat,
          longitude::double precision     AS lng,
          (permit_status = 'Permit Issued'
            AND (expired_date IS NULL OR expired_date = ''
                 OR LEFT(expired_date, 10) >= ${today})) AS active
        FROM permits
        WHERE bbl IS NOT NULL AND bbl <> ''
          AND latitude  ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND longitude ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND latitude::double precision  BETWEEN ${bbox.minLat} AND ${bbox.maxLat}
          AND longitude::double precision BETWEEN ${bbox.minLng} AND ${bbox.maxLng}
      ),
      -- One group per (bbl, address). Coords, borough and nta come from
      -- the group's first row by id.
      t AS (
        SELECT
          bbl, h, s,
          COUNT(*)                             AS n,
          COUNT(*) FILTER (WHERE active)       AS a,
          (ARRAY_AGG(lat     ORDER BY id))[1]  AS lat,
          (ARRAY_AGG(lng     ORDER BY id))[1]  AS lng,
          (ARRAY_AGG(borough ORDER BY id))[1]  AS borough,
          (ARRAY_AGG(nta     ORDER BY id))[1]  AS nta
        FROM r
        GROUP BY bbl, h, s
      ),
      -- Window functions instead of joins: right after a sync swap the
      -- table has no planner statistics, and a join version of this query
      -- fell into a nested loop that took 33 s on Neon (293 ms this way).
      w AS (
        SELECT
          t.*,
          ROW_NUMBER() OVER (PARTITION BY bbl ORDER BY n DESC, h || E'\t' || s) AS rk,
          SUM(a) OVER (PARTITION BY bbl)::int AS active_count,
          ARRAY_AGG(NULLIF(TRIM(h || ' ' || s), '')) OVER (PARTITION BY bbl) AS addrs
        FROM t
      )
      SELECT bbl, h AS house, s AS street, borough, nta, lat, lng,
             active_count AS active, addrs
      FROM w
      -- The table also holds 2 years of past permits (story 23); the map
      -- shows parcels with active work only.
      WHERE rk = 1 AND active_count > 0
    `;

    res.setHeader(
      'Cache-Control',
      'public, s-maxage=86400, stale-while-revalidate=86400',
    );
    const points = (rows as Array<Record<string, unknown>>).map((r) => ({
      bbl: r.bbl,
      house: r.house,
      street: r.street,
      borough: r.borough,
      nta: r.nta,
      lat: r.lat,
      lng: r.lng,
      active: r.active,
      addrs: ((r.addrs as Array<string | null>) ?? []).filter(Boolean),
    }));
    return res.status(200).json(points);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[GET /api/parcels] failed:', message);
    return res.status(500).json({ error: message });
  }
}
