// ---------------------------------------------------------------------------
// /sitemap.xml and /sitemap-{n}.xml  (vercel.json rewrites to here)
//
// Lists every parcel with an active permit or a permit issued in the last
// 2 years (story 23), one URL per BBL, with lastmod = its most recent issued
// (or approved) date. Under 50,000 URLs: /sitemap.xml is a plain urlset.
// Above that (63,000 in December 2026), it becomes a sitemap index pointing
// at /sitemap-1.xml, /sitemap-2.xml, ...
// Parcels whose permits are all older than the window are noindex and never
// listed.
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from '../lib/db.js';
import { nycToday } from '../lib/nycDate.js';
import { getSiteUrl } from '../lib/site.js';
import { historyWindowStart } from '../lib/historyWindow.js';

const MAX_URLS_PER_SITEMAP = 50_000;

interface SitemapRow {
  bbl: string;
  lastmod: string | null;
}

async function listedParcels(): Promise<SitemapRow[]> {
  // Same definitions as lib/parcelData.ts isIndexable: an active permit
  // (re-checked at read time, so one that expired since the last sync
  // doesn't count), or a permit issued in the window. Dates are stored as
  // ISO text, so lexical compares against YYYY-MM-DD are exact.
  const today = nycToday(); // New York's date, not UTC's (story 14)
  const since = historyWindowStart(today);
  const rows = await sql`
    SELECT
      bbl,
      MAX(LEFT(COALESCE(NULLIF(issued_date, ''), NULLIF(approved_date, '')), 10)) AS lastmod
    FROM permits
    WHERE bbl ~ '^[1-5][0-9]{9}$'
    GROUP BY bbl
    HAVING
      BOOL_OR(permit_status = 'Permit Issued'
        AND (expired_date IS NULL OR expired_date = '' OR LEFT(expired_date, 10) >= ${today}))
      OR MAX(LEFT(issued_date, 10)) FILTER (WHERE issued_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}') >= ${since}
    ORDER BY bbl
  `;
  return rows as SitemapRow[];
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function urlset(site: string, rows: SitemapRow[]): string {
  const urls = rows
    .map((r) => {
      const lastmod =
        r.lastmod && /^\d{4}-\d{2}-\d{2}$/.test(r.lastmod)
          ? `<lastmod>${r.lastmod}</lastmod>`
          : '';
      return `  <url><loc>${xmlEscape(`${site}/parcel/${r.bbl}`)}</loc>${lastmod}</url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function sitemapIndex(site: string, chunks: SitemapRow[][]): string {
  const entries = chunks
    .map((chunk, i) => {
      const lastmod = chunk.reduce<string>(
        (max, r) => (r.lastmod && r.lastmod > max ? r.lastmod : max),
        '',
      );
      const lm = lastmod ? `<lastmod>${lastmod}</lastmod>` : '';
      return `  <sitemap><loc>${xmlEscape(`${site}/sitemap-${i + 1}.xml`)}</loc>${lm}</sitemap>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</sitemapindex>\n`;
}

function requestOrigin(req: VercelRequest): string {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? 'https';
  const host =
    (req.headers['x-forwarded-host'] as string | undefined) ??
    (req.headers.host as string | undefined) ??
    '';
  return host ? `${proto}://${host}` : '';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const site = getSiteUrl(requestOrigin(req) || undefined);
  const pageParam = String(req.query.page ?? '').trim();

  let rows: SitemapRow[];
  try {
    rows = await listedParcels();
  } catch (err) {
    console.error('[sitemap] query failed', err);
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    return res.status(503).send('Sitemap temporarily unavailable');
  }

  const chunks: SitemapRow[][] = [];
  for (let i = 0; i < rows.length; i += MAX_URLS_PER_SITEMAP) {
    chunks.push(rows.slice(i, i + MAX_URLS_PER_SITEMAP));
  }

  let body: string;
  if (pageParam) {
    const page = Number(pageParam);
    const chunk = Number.isInteger(page) && page >= 1 ? chunks[page - 1] : undefined;
    if (!chunk || chunks.length <= 1) {
      res.setHeader('Cache-Control', 'public, s-maxage=21600');
      return res.status(404).send('Not found');
    }
    body = urlset(site, chunk);
  } else if (chunks.length > 1) {
    body = sitemapIndex(site, chunks);
  } else {
    body = urlset(site, rows);
  }

  res.setHeader('Cache-Control', 'public, s-maxage=21600, stale-while-revalidate=86400');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  return res.status(200).send(body);
}
