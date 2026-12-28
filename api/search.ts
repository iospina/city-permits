// ---------------------------------------------------------------------------
// GET /api/search
// Buildings in our permits table whose house number starts with the query, for
// when a number is all that has been typed. Whole addresses come from NYC
// GeoSearch (src/services/geosearch.ts).
//
// Query params:
//   q  — REQUIRED. "75", "31-48" or "31-". Anything else returns 400.
//
// Response: SearchSuggestion[].
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from '../lib/db.js';
import { formatBorough, formatStreetAddress } from '../src/utils/formatters.js';
import type { SearchSuggestion } from '../src/types/index.js';

const HOUSE_NO_REGEX = /^\d{1,6}(-\d{0,4})?$/;
const MAX_RESULTS = 8;

interface PermitRow {
  bbl: string;
  house_no: string;
  street_name: string;
  borough: string;
  latitude: string;
  longitude: string;
}

export default async function handler(
  req: VercelRequest,
  res: VercelResponse,
) {
  const q = String(req.query.q ?? '').trim();
  if (!HOUSE_NO_REGEX.test(q)) {
    return res.status(400).json({
      error: 'q must be a house number, like 75 or 31-48',
    });
  }

  try {
    // Get up to 20 candidate rows. Exact-house-number matches surface first,
    // then shorter prefix matches (so "75" prefers "75" over "750"), then
    // alphabetic by street. We dedupe by BBL in JS afterwards — a single
    // BBL can carry many permit rows, but the UI wants one suggestion each.
    const prefix = `${q}%`;
    const rows = (await sql`
      SELECT bbl, house_no, street_name, borough, latitude, longitude
      FROM permits
      WHERE house_no LIKE ${prefix}
        AND latitude  ~ '^-?[0-9]+(\.[0-9]+)?$'
        AND longitude ~ '^-?[0-9]+(\.[0-9]+)?$'
      ORDER BY
        (house_no = ${q}) DESC,
        char_length(house_no),
        house_no,
        street_name
      LIMIT 20
    `) as unknown as PermitRow[];

    const seenBbls = new Set<string>();
    const results: SearchSuggestion[] = [];
    for (const r of rows) {
      if (!r.bbl || seenBbls.has(r.bbl)) continue;
      seenBbls.add(r.bbl);

      const borough = formatBorough(r.borough || '');
      const text = formatStreetAddress(`${r.house_no || ''} ${r.street_name || ''}`);
      const placeName = borough ? `${text}, ${borough}` : text;

      results.push({
        id: `bbl:${r.bbl}`,
        bbl: r.bbl,
        placeName,
        text,
        center: [Number(r.longitude), Number(r.latitude)],
      });

      if (results.length >= MAX_RESULTS) break;
    }

    res.setHeader(
      'Cache-Control',
      'public, s-maxage=86400, stale-while-revalidate=86400',
    );
    return res.status(200).json(results);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[GET /api/search] failed:', message);
    return res.status(500).json({ error: message });
  }
}
