// ---------------------------------------------------------------------------
// /sitemap.xml and /sitemap-{n}.xml  (vercel.json rewrites to here)
//
// Lists every parcel with at least one active permit, one URL per BBL, with
// lastmod = most recent issued (or approved) date among its active permits.
// Under 50,000 URLs: /sitemap.xml is a plain urlset. Above that, it becomes
// a sitemap index pointing at /sitemap-1.xml, /sitemap-2.xml, ...
// Expired-only parcels are noindex and never listed.
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { sql } from '../lib/db.js';
import { nycToday } from '../lib/nycDate.js';
import { getSiteUrl } from '../lib/site.js';

const MAX_URLS_PER_SITEMAP = 50_000;

interface SitemapRow {
  bbl: string;
  lastmod: string | null;
}

async function activeParcels(): Promise<SitemapRow[]> {
  // Same "active" definition as lib/sync.ts, re-checked at read time so a
  // permit that expired since the last sync drops out. Dates are stored as
  // ISO text, so a lexical compare against today's date is exact.
  const today = nycToday(); // New York's date, not UTC's (story 14)
  const rows = await sql`
    SELECT
      bbl,
      MAX(LEFT(COALESCE(NULLIF(issued_date, ''), NULLIF(approved_date, '')), 10)) AS lastmod
    FROM permits
    WHERE bbl ~ '^[1-5][0-9]{9}$'
      AND permit_status = 'Permit Issued'
      AND (expired_date IS NULL OR expired_date = '' OR LEFT(expired_date, 10) >= ${today})
    GROUP BY bbl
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
    rows = await activeParcels();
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
