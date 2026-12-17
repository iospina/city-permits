// ---------------------------------------------------------------------------
// dataService.ts
// Fetches permit rows from the City Permits-owned API endpoint.
//
// History: pre-Brooklyn-Mirage-launch this file fetched directly from the
// NYC Open Data API (rbx6-tga4) from the browser, capped at 10 000 rows.
// The May 2026 audit revealed that cap was silently dropping ~90% of active
// permits citywide. The fix was structural: a server-side daily sync into a
// City Permits-owned Postgres database, with the client reading from a City Permits endpoint.
// See db/schema.sql, lib/sync.ts, and api/parcels.ts.
//
// Slim-payload migration (May 2026): the client now requests permits by
// viewport bbox instead of pulling the full citywide payload (~93 MB raw).
// Single-BBL fetches via /api/parcels/[bbl] cover the few paths that need
// a specific parcel regardless of viewport — share-link landings, browser
// back/forward to a /parcel/{bbl} URL, alias-suggestion resolution.
// ---------------------------------------------------------------------------

import type { ParcelPoint, RawPermitRow } from '../types';

const PARCELS_ENDPOINT = '/api/parcels';

export interface Bbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

/**
 * Fetch one map point per parcel inside `bbox`: position, address and active
 * count, no permit rows. Bbox is `[minLng, minLat, maxLng, maxLat]` in
 * decimal degrees; the server rejects boxes larger than 1° per side.
 * Full permits for a parcel come from fetchPermitRowsForBbl.
 */
export async function fetchParcelPointsInBbox(bbox: Bbox): Promise<ParcelPoint[]> {
  const params = new URLSearchParams({
    bbox: `${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat}`,
  });
  const url = `${PARCELS_ENDPOINT}?${params.toString()}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch parcels in bbox: ${response.status} ${response.statusText}`,
    );
  }

  return (await response.json()) as ParcelPoint[];
}

/**
 * Fetch every permit row at a single BBL. Used for paths that need a
 * specific parcel regardless of viewport: cold-start `/parcel/{bbl}`
 * hydration, browser back/forward, alias resolution from search.
 *
 * Returns an empty array if the BBL has no active permits.
 */
export async function fetchPermitRowsForBbl(bbl: string): Promise<RawPermitRow[]> {
  const url = `${PARCELS_ENDPOINT}/${encodeURIComponent(bbl)}`;

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch permits for BBL ${bbl}: ${response.status} ${response.statusText}`,
    );
  }

  return (await response.json()) as RawPermitRow[];
}

/**
 * Story 23: permits from before the table's 2-year window, read live from
 * DOB by the server. Throws on failure; the sheet then shows what it has.
 */
export async function fetchOlderPermitRows(bbl: string): Promise<RawPermitRow[]> {
  const url = `${PARCELS_ENDPOINT}/${encodeURIComponent(bbl)}?older=1`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch older permits for BBL ${bbl}: ${response.status} ${response.statusText}`);
  }
  return (await response.json()) as RawPermitRow[];
}
