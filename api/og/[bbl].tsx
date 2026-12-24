// ---------------------------------------------------------------------------
// /api/og/[bbl]
// Per-parcel Open Graph image. Returns a 1200×630 PNG with the parcel's
// address, borough, active permit count (or its past permits), venue alias name (when applicable),
// and a Mapbox static map of the parcel's actual location.
//
// Runs in the Edge runtime via @vercel/og — fast cold starts and global
// distribution, since OG crawlers (Slack, iMessage, X, LinkedIn) hit this
// endpoint from anywhere in the world. Reads the permit summary from Neon
// over HTTP (no WebSocket pool, no node-specific deps).
//
// Called from render-parcel.ts via meta tag substitution:
//   <meta property="og:image" content="/api/og/{bbl}" />
//
// Caching: 1-day s-maxage. The DB only updates after the daily cron sync,
// so we can hold images at Vercel's edge for the full day.
// ---------------------------------------------------------------------------

import { ImageResponse } from '@vercel/og';
import { neon } from '@neondatabase/serverless';
import { withFilings } from '../../lib/jobFilings.js';
import { nycToday } from '../../lib/nycDate.js';
import { lookupParcelRows } from '../../lib/parcelData.js';
import { groupRowsIntoParcels } from '../../src/services/parcelGrouping.js';
import { describePastPermits } from '../../src/services/parcelSummary.js';
import { findVenueAliasByBbl } from '../../src/services/venueAliases.js';
import {
  formatStreetAddress,
  formatBorough,
} from '../../src/utils/formatters.js';

export const config = {
  runtime: 'edge',
};

interface ParcelSummaryRow {
  house_no: string | null;
  street_name: string | null;
  borough: string | null;
  latitude: string | null;
  longitude: string | null;
  total: number;
}

// Brand palette — kept in sync with src/styles/index.css and MapView marker colors.
const BLUE = '#0062CF';
const INK = '#0a0a0a';
const MUTED = '#5a5a5a';
const BG = '#fafafa';

// OG image dimensions.
const W = 1200;
const H = 630;
// Right half holds the map; left half holds the text.
const MAP_W = 600;
const TEXT_W = W - MAP_W;

/**
 * Build a Mapbox Static Images URL centered on the parcel with a pin at the
 * exact coordinates. Style matches the in-app map (light-v11). Returns null
 * if any input is missing — the JSX falls back to a typography-only layout.
 */
function buildMapUrl(
  lat: number,
  lng: number,
  token: string,
): string {
  // pin-l = large pin, +HEX = colour. Mapbox draws this on top of the map.
  const overlay = `pin-l+${BLUE.replace('#', '')}(${lng},${lat})`;
  // zoom 15 shows roughly a block in NYC. @2x doubles pixel density for
  // crisper rendering on retina displays.
  return (
    `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${overlay}` +
    `/${lng},${lat},15/${MAP_W}x${H}@2x?access_token=${token}`
  );
}

export default async function handler(req: Request) {
  const url = new URL(req.url);
  // Extract bbl from /api/og/{bbl} — accept trailing .png for crawlers that
  // expect an explicit image extension.
  const segment = url.pathname.split('/').pop() ?? '';
  const bbl = segment.replace(/\.png$/, '');

  if (!/^\d{10}$/.test(bbl)) {
    return new Response('invalid bbl', { status: 400 });
  }

  // Best-effort DB lookup. If anything fails, we still render a generic
  // City Permits-branded card rather than 500-ing — a poor preview is better than
  // a broken share link.
  let address = '';
  let borough = '';
  let permitCount = 0;
  let lat: number | null = null;
  let lng: number | null = null;

  try {
    const sql = neon(process.env.DATABASE_URL!);
    // Plurality picker: group rows by (house_no, street_name), pick the
    // most-frequent pair, return one geocoded row from that group. Beats
    // LIMIT 1 for multi-door BBLs (Brooklyn Mirage spans 140/144/528;
    // Pacific Park spans 13 doors — DOB files most permits at the primary
    // address, so MAX(COUNT(*)) lands on the recognizable one).
    //
    // Tie-break alphabetically on house_no/street_name for stability,
    // then by row id for full determinism. The count is of ACTIVE permits
    // only: the table also holds 2 years of past permits (story 23).
    const today = nycToday();
    const rows = (await sql`
      WITH bbl_permits AS (
        SELECT house_no, street_name, borough, latitude, longitude,
          -- A renewal isn't another permit (story 32).
          CONCAT(COALESCE(NULLIF(work_permit, ''), id::text), '|', work_type) AS permit,
          (permit_status = 'Permit Issued'
            AND (expired_date IS NULL OR expired_date = ''
                 OR LEFT(expired_date, 10) >= ${today})) AS active
        FROM permits
        WHERE bbl = ${bbl}
          AND latitude  ~ '^-?[0-9]+(\.[0-9]+)?$'
          AND longitude ~ '^-?[0-9]+(\.[0-9]+)?$'
      ),
      counts AS (
        SELECT house_no, street_name, COUNT(*)::int AS n
        FROM bbl_permits
        GROUP BY house_no, street_name
      ),
      winner AS (
        SELECT house_no, street_name
        FROM counts
        ORDER BY n DESC, house_no, street_name
        LIMIT 1
      )
      SELECT
        p.house_no,
        p.street_name,
        p.borough,
        p.latitude,
        p.longitude,
        (SELECT COUNT(DISTINCT permit)::int FROM bbl_permits WHERE active) AS total
      FROM bbl_permits p
      JOIN winner w
        ON p.house_no = w.house_no AND p.street_name = w.street_name
      LIMIT 1
    `) as ParcelSummaryRow[];

    if (rows.length > 0) {
      const r = rows[0];
      const houseNo = (r.house_no ?? '').trim();
      const streetName = (r.street_name ?? '').replace(/\s+/g, ' ').trim();
      // Same Title Case + street-suffix abbreviation treatment as the in-app
      // H1, so the share card image reads "112 White St" instead of
      // "112 WHITE STREET". Friendly-name overrides (Brooklyn Mirage,
      // Pacific Park, etc.) are applied below and bypass this entirely.
      address = formatStreetAddress(
        [houseNo, streetName].filter(Boolean).join(' '),
      );
      borough = r.borough ? formatBorough(r.borough) : '';
      permitCount = r.total;
      const parsedLat = Number(r.latitude);
      const parsedLng = Number(r.longitude);
      if (Number.isFinite(parsedLat) && Number.isFinite(parsedLng)) {
        lat = parsedLat;
        lng = parsedLng;
      }
    }
  } catch (err) {
    console.error('[og] db lookup failed for bbl', bbl, err);
  }

  // Nothing active: say what the parcel had, in the page title's words (story
  // 31). Same lookup as the page, so parcels whose permits are all older than
  // the table's 2 years, read live from DOB, get their address too.
  let pastText = '';
  if (permitCount === 0) {
    try {
      const found = await lookupParcelRows(bbl);
      if (found.kind === 'active' || found.kind === 'recent' || found.kind === 'expired') {
        const { rows } = await withFilings(found.rows, { liveForMissing: found.kind === 'expired' });
        const parcel = groupRowsIntoParcels(rows)[0];
        if (parcel) {
          permitCount = parcel.activePermits.length;
          if (permitCount === 0) pastText = describePastPermits(parcel.permitHistory, parcel.pastFilings);
          address ||= formatStreetAddress(parcel.displayAddress);
          borough ||= parcel.borough ? formatBorough(parcel.borough) : '';
          if (lat === null && parcel.latitude && parcel.longitude) {
            lat = parcel.latitude;
            lng = parcel.longitude;
          }
        }
      }
    } catch (err) {
      console.error('[og] past permits lookup failed for bbl', bbl, err);
    }
  }

  const alias = findVenueAliasByBbl(bbl);
  const venueName = alias ? alias.name : null;

  // Aliased BBLs override the plurality-derived address with the curated
  // one — keeps Brooklyn Mirage on 140 Stewart, Pacific Park on 104
  // Carlton, Chinatown jail on 124–125 White, regardless of what DOB has
  // filed under any single house_no. The friendly *name* still passes
  // through unchanged (set into `venueName` above); only the secondary
  // address subline gets the same Title Case + suffix treatment as the
  // in-app secondary-address line.
  if (alias) address = formatStreetAddress(alias.displayAddress);

  // If the DB row had no coords but the alias entry has approximate ones,
  // use those — Pacific Park and Chinatown jail both have centroid coords
  // baked into the alias table for cases where the rep row lacks geocoding.
  if ((lat === null || lng === null) && alias) {
    [lng, lat] = alias.center;
  }

  const mapboxToken = process.env.VITE_MAPBOX_ACCESS_TOKEN;
  const mapUrl =
    lat !== null && lng !== null && mapboxToken
      ? buildMapUrl(lat, lng, mapboxToken)
      : null;

  const displayHeadline = venueName || address || 'City Permits';
  const displaySubline = venueName
    ? address
      ? `${address} · ${borough}`
      : borough
    : borough;
  const noun = permitCount === 1 ? 'permit' : 'permits';
  // When it takes two lines, break before the sign-off, not inside its date.
  const pastLine = pastText.replace(/(signed off|expired) \w{3} \d{4}$/, (m) => m.replace(/ /g, '\u00a0'));
  const permitText = permitCount > 0 ? `${permitCount} active ${noun}` : pastLine;

  // Headline sizing: scales down when the venue name is present (longer
  // text) so it fits comfortably in the left-half text column.
  const headlineFontSize = venueName ? 56 : 64;

  return new ImageResponse(
    (
      <div
        style={{
          height: '100%',
          width: '100%',
          display: 'flex',
          background: BG,
          fontFamily: 'system-ui, -apple-system, sans-serif',
        }}
      >
        {/* ---- Left column: text content -------------------------------- */}
        <div
          style={{
            width: TEXT_W,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            padding: '52px 48px',
          }}
        >
          {/* Wordmark */}
          <div
            style={{
              fontSize: 24,
              color: BLUE,
              fontWeight: 600,
              letterSpacing: -0.5,
            }}
          >
            City Permits
          </div>

          {/* Headline + subline take the remaining vertical space */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
            }}
          >
            <div
              style={{
                fontSize: headlineFontSize,
                fontWeight: 700,
                color: INK,
                lineHeight: 1.05,
                letterSpacing: -1.5,
              }}
            >
              {displayHeadline}
            </div>
            {displaySubline ? (
              <div
                style={{
                  fontSize: 26,
                  color: MUTED,
                  marginTop: 16,
                  letterSpacing: -0.3,
                }}
              >
                {displaySubline}
              </div>
            ) : null}
          </div>

          {/* Footer: permit count pill */}
          <div style={{ display: 'flex' }}>
            {permitText ? (
              <div
                style={{
                  background: BLUE,
                  color: 'white',
                  borderRadius: 26,
                  padding: '14px 28px',
                  // Past permits say more: smaller, and two lines when needed.
                  fontSize: pastText ? 21 : 24,
                  fontWeight: 600,
                  letterSpacing: -0.3,
                }}
              >
                {permitText}
              </div>
            ) : null}
          </div>
        </div>

        {/* ---- Right column: Mapbox static map -------------------------- */}
        {/* Fallback: if no map URL, render a tinted panel with the BBL.
            Keeps the layout balanced rather than leaving a white void. */}
        <div
          style={{
            width: MAP_W,
            height: '100%',
            display: 'flex',
            position: 'relative',
          }}
        >
          {mapUrl ? (
            <img
              src={mapUrl}
              width={MAP_W}
              height={H}
              style={{ objectFit: 'cover' }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: '#eef3f9',
                color: MUTED,
                fontSize: 22,
                letterSpacing: -0.3,
              }}
            >
              BBL {bbl}
            </div>
          )}
        </div>
      </div>
    ),
    {
      width: W,
      height: H,
      headers: {
        'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=86400',
      },
    },
  );
}
