// ---------------------------------------------------------------------------
// /api/render-parcel
// Server-rendered HTML for /parcel/{bbl} (vercel.json rewrites to here).
//
// What the response carries:
//   - Per-parcel <title>, meta description, canonical, robots, OG/Twitter.
//   - The app itself rendered to HTML with the parcel sheet open, so the
//     address, permit list and dates are in the raw HTML before the map
//     loads. The parcel JSON rides along in window.__CP_SSR__ and main.tsx
//     hydrates the markup instead of replacing it.
//
// Parcel states (see lib/parcelData.ts):
//   active   - 200, indexable, in the sitemap.
//   recent   - 200, past permits only, from the table: indexable and in the
//              sitemap when one was issued in the last 2 years (story 23).
//   expired  - 200, noindex, rendered with its older history read from DOB.
//   none     - unknown BBL or never had a permit: 404 + app shell, noindex.
//   invalid  - malformed BBL: 404 + app shell, noindex.
//   error    - DB or DOB failure: 200 + app shell, noindex, short cache.
//              Never a 404, so an outage can't deindex pages.
//
// Caching: CDN holds successful responses 6h and may serve them stale for a
// further 24h while revalidating (ISR equivalent for a non-Next app).
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getStoredSummary, isIndexable, lookupParcelRows, type ParcelLookup } from '../lib/parcelData.js';
import { withFilings } from '../lib/jobFilings.js';
import { describeWithProject } from '../src/services/projects.js';
import { describePastPermits, summarizeParcel } from '../src/services/parcelSummary.js';
import { nycToday } from '../lib/nycDate.js';
import { getSiteUrl } from '../lib/site.js';
import { findVenueAliasByBbl } from '../src/services/venueAliases.js';
import {
  cleanJobDescription,
  formatBorough,
  formatStreetAddress,
} from '../src/utils/formatters.js';
import type { Parcel, Permit, RawPermitRow } from '../src/types/index.js';

const CACHE_OK = 'public, s-maxage=21600, stale-while-revalidate=86400';
const CACHE_ERROR = 'public, s-maxage=60';
const DESCRIPTION_MAX = 160;

// ---------------------------------------------------------------------------
// Base HTML and SSR module
// ---------------------------------------------------------------------------

let cachedDistHtml: string | null = null;

/**
 * Production (after `vite build`): dist/index.html with hashed assets,
 * cached per cold start. Development (`vercel dev`): fetch / from the dev
 * server so Vite's HMR transforms are present (not cached).
 */
async function getBaseHtml(req: VercelRequest): Promise<string> {
  if (cachedDistHtml !== null) return cachedDistHtml;

  const distPath = resolve(process.cwd(), 'dist/index.html');
  if (existsSync(distPath)) {
    cachedDistHtml = readFileSync(distPath, 'utf-8');
    return cachedDistHtml;
  }

  const url = `${requestOrigin(req, 'http')}/`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `render-parcel: dev base HTML fetch failed at ${url}: ${response.status} ${response.statusText}`,
    );
  }
  return response.text();
}

interface SsrModule {
  renderParcelApp: (parcel: Parcel) => string;
  groupRowsIntoParcels: (rows: RawPermitRow[]) => Parcel[];
  bookmarkPatchScript: (parcelId: string) => string;
}
let cachedSsr: SsrModule | null | undefined;

/**
 * Load dist-server/entry-server.js (built by `vite build --ssr`): the app
 * renderer plus the client's own row grouping. Absent in `vercel dev`; then
 * parcel pages fall back to the plain app shell.
 */
async function getSsrModule(): Promise<SsrModule | null> {
  if (cachedSsr !== undefined) return cachedSsr;
  const path = resolve(process.cwd(), 'dist-server/entry-server.js');
  if (!existsSync(path)) {
    console.warn('[render-parcel] dist-server/entry-server.js missing; no SSR');
    cachedSsr = null;
    return null;
  }
  cachedSsr = (await import(pathToFileURL(path).href)) as SsrModule;
  return cachedSsr;
}

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** JSON safe to inline in a <script> block. */
function inlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** Replace a tag if present; never inject a partial tag. */
function replaceTag(html: string, pattern: RegExp, replacement: string): string {
  return pattern.test(html) ? html.replace(pattern, () => replacement) : html;
}

/** Insert (or replace) a tag just before </head>. */
function upsertHeadTag(html: string, pattern: RegExp, tag: string): string {
  if (pattern.test(html)) return html.replace(pattern, () => tag);
  return html.replace('</head>', () => `    ${tag}\n  </head>`);
}

function requestOrigin(req: VercelRequest, fallbackProto: string): string {
  const proto =
    (req.headers['x-forwarded-proto'] as string | undefined) ?? fallbackProto;
  const host =
    (req.headers['x-forwarded-host'] as string | undefined) ??
    (req.headers.host as string | undefined) ??
    'localhost:3000';
  return `${proto}://${host}`;
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

function permitDate(p: Permit): string {
  return p.issuedDate || p.approvedDate || '';
}

function byMostRecent(a: Permit, b: Permit): number {
  return permitDate(b).localeCompare(permitDate(a));
}

/** "2026-11-03T00:00:00.000" -> "Nov 3, 2026". Date part only, no TZ drift. */
function formatDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return '';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** "a", "a and b", "a, b and c" */
function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function workTypesOf(permits: Permit[]): string[] {
  const seen = new Set<string>();
  for (const p of permits) {
    const t = p.workType.trim().toLowerCase();
    if (t) seen.add(t);
  }
  return [...seen];
}

/** Lowercase the first letter of a cleaned job description for mid-sentence use. */
function midSentence(desc: string): string {
  const d = cleanJobDescription(desc).replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!d) return '';
  // Keep a leading acronym ("DOB", "NYCHA") as is.
  if (/^[A-Z]{2,}\b/.test(d)) return d;
  return d.charAt(0).toLowerCase() + d.slice(1);
}

/**
 * First sentence of a job description, or null if it can't be shown whole
 * within `max` characters. Never cut mid-phrase: a clipped description
 * reads worse than none.
 */
function firstSentenceWithin(s: string, max: number): string | null {
  const first = s.split(/(?<=[.!?])\s+|;\s+/)[0].replace(/[.,;:\s]+$/, '').trim();
  return first && first.length <= max ? first : null;
}

/**
 * One plain-language sentence: what work, status, most recent permit date,
 * and, when it fits, what the latest filing says is being built.
 */
export function buildDescription(parcel: Parcel): string {
  const active = [...parcel.activePermits].sort(byMostRecent);

  if (active.length > 0) {
    const n = active.length;
    const noun = n === 1 ? 'permit' : 'permits';
    const types = workTypesOf(active).slice(0, 3);
    const typeClause = types.length ? ` for ${joinList(types)} work` : '';
    const latest = active[0];
    const day = formatDay(permitDate(latest));
    const base = `${n} active DOB ${noun}${typeClause}`;
    const dated = day ? `${base}, the most recent issued ${day}` : base;
    const room = DESCRIPTION_MAX - dated.length - ', for .'.length;
    const what = firstSentenceWithin(midSentence(latest.jobDescription), room);
    return what ? `${dated}, for ${what}.` : `${dated}.`;
  }

  const history = [...parcel.permitHistory].sort(byMostRecent);
  const last = history[0];
  if (!last) return 'No active construction permits at this address.';
  // Story 31: starts with the permit, not with what isn't there.
  const type = last.workType.trim().toLowerCase();
  const expired = formatDay(last.expiredDate);
  const issued = formatDay(permitDate(last));
  const what = type ? `The last DOB permit here, for ${type} work,` : 'The last DOB permit here';
  if (expired) return `${what} expired ${expired}.`;
  if (issued) return `${what} was issued ${issued}.`;
  return type ? `Past DOB permits here, the last one for ${type} work.` : 'Past DOB permits here.';
}

export function buildTitle(parcel: Parcel): string {
  const addr = formatStreetAddress(parcel.displayAddress);
  const borough = parcel.borough ? formatBorough(parcel.borough) : '';
  const place = borough ? `${addr}, ${borough}` : addr;
  const n = parcel.activePermits.length;
  const count =
    n === 0 ? describePastPermits(parcel.permitHistory, parcel.pastFilings) : `${n} active ${n === 1 ? 'permit' : 'permits'}`;
  return `${place} · ${count} | City Permits`;
}

/** Share-card title: venue name when the BBL has one (Brooklyn Mirage etc.). */
function buildOgTitle(parcel: Parcel): string {
  const alias = findVenueAliasByBbl(parcel.bbl);
  if (alias) return `${alias.name}, ${alias.borough}`;
  const addr = formatStreetAddress(parcel.displayAddress);
  const borough = parcel.borough ? formatBorough(parcel.borough) : '';
  return borough ? `${addr}, ${borough}` : addr;
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

function parcelFromLookup(result: ParcelLookup, ssr: SsrModule | null): Parcel | null {
  if (!ssr) return null;
  if (result.kind !== 'active' && result.kind !== 'recent' && result.kind !== 'expired') return null;
  return ssr.groupRowsIntoParcels(result.rows)[0] ?? null;
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    await renderParcel(req, res);
  } catch (err) {
    // Last resort: never fail a parcel URL with a 5xx. Serve the plain app
    // shell, noindex, short cache, exactly like a data-layer outage.
    console.error('[render-parcel] unexpected failure', err);
    if (process.env.VERCEL_ENV !== 'production') {
      res.setHeader('X-Render-Error', String(err instanceof Error ? err.stack ?? err.message : err).slice(0, 900).replace(/\s+/g, ' '));
    }
    let html = cachedDistHtml ?? '';
    try {
      html = html || (await getBaseHtml(req));
    } catch {
      // nothing more to try
    }
    html = upsertHeadTag(html, /<meta name="robots"[^>]*\/?>/i, '<meta name="robots" content="noindex, follow" />');
    res.setHeader('Cache-Control', CACHE_ERROR);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).send(html);
  }
}

async function renderParcel(req: VercelRequest, res: VercelResponse) {
  const bbl = String(req.query.bbl ?? '').trim();
  let html = await getBaseHtml(req);
  const site = getSiteUrl(requestOrigin(req, 'https'));
  const canonical = `${site}/parcel/${bbl}`;

  const [result, ssr, stored] = await Promise.all([
    lookupParcelRows(bbl),
    getSsrModule(),
    getStoredSummary(bbl),
  ]);
  // The filings behind the permits, for the project cards (stories 29, 30).
  let filingsOk = true;
  if (result.kind === 'active' || result.kind === 'recent' || result.kind === 'expired') {
    const filed = await withFilings(result.rows, { liveForMissing: result.kind === 'expired' });
    result.rows = filed.rows;
    filingsOk = filed.ok;
  }
  const parcel = parcelFromLookup(result, ssr);
  // Story 25: the one-line summary rides in the SSR payload so the hydrated
  // sheet shows exactly this text. Parcels in the permits table use the
  // nightly summary; older history read live from DOB is summarized now.
  // With projects the summary names the first one from its filing (story 29),
  // so it is made here; the nightly one is the wording with no filing.
  if (parcel) {
    const nightly = result.kind === 'active' || result.kind === 'recent';
    parcel.summary =
      (nightly && !parcel.projects?.length ? stored : null) ??
      summarizeParcel(parcel);
    parcel.dataAsOf ??= nycToday();
  }

  // Status, robots and cache by case.
  let status = 200;
  let cache = CACHE_OK;
  let indexable = false;
  if (result.kind === 'invalid' || result.kind === 'none') {
    status = 404;
  } else if (result.kind === 'error' || !parcel) {
    cache = CACHE_ERROR;
  } else if (isIndexable(result)) {
    // Active, or past permits issued in the last 2 years (story 23).
    indexable = true;
  }
  if (!filingsOk) cache = CACHE_ERROR;

  html = upsertHeadTag(
    html,
    /<meta name="robots"[^>]*\/?>/i,
    `<meta name="robots" content="${indexable ? 'index, follow' : 'noindex, follow'}" />`,
  );

  if (parcel) {
    const title = buildTitle(parcel);
    // Story 25: the summary is the page's description when there is one.
    // Story 29: with a project card, what is being built comes first.
    const project = parcel.projects?.[0];
    const description = project
      ? describeWithProject(project, parcel.summary)
      : parcel.summary || buildDescription(parcel);
    const ogTitle = buildOgTitle(parcel);
    const ogImage = `${site}/api/og/${bbl}`;

    html = replaceTag(html, /<title>[^<]*<\/title>/, `<title>${escapeHtml(title)}</title>`);
    html = replaceTag(html, /<meta name="description"[^>]*\/?>/i, `<meta name="description" content="${escapeAttr(description)}" />`);
    html = upsertHeadTag(html, /<link rel="canonical"[^>]*\/?>/i, `<link rel="canonical" href="${escapeAttr(canonical)}" />`);
    html = replaceTag(html, /<meta property="og:title"[^>]*\/?>/i, `<meta property="og:title" content="${escapeAttr(ogTitle)}" />`);
    html = replaceTag(html, /<meta property="og:description"[^>]*\/?>/i, `<meta property="og:description" content="${escapeAttr(description)}" />`);
    html = replaceTag(html, /<meta property="og:url"[^>]*\/?>/i, `<meta property="og:url" content="${escapeAttr(canonical)}" />`);
    html = replaceTag(html, /<meta property="og:image"[^>]*\/?>/i, `<meta property="og:image" content="${escapeAttr(ogImage)}" />`);
    html = replaceTag(html, /<meta name="twitter:title"[^>]*\/?>/i, `<meta name="twitter:title" content="${escapeAttr(ogTitle)}" />`);
    html = replaceTag(html, /<meta name="twitter:description"[^>]*\/?>/i, `<meta name="twitter:description" content="${escapeAttr(description)}" />`);
    html = replaceTag(html, /<meta name="twitter:image"[^>]*\/?>/i, `<meta name="twitter:image" content="${escapeAttr(ogImage)}" />`);

    try {
      if (ssr) {
        const appHtml = ssr.renderParcelApp(parcel);
        html = html.replace(
          /<div id="root"><\/div>/,
          () =>
            // The bookmark script runs before first paint, so a saved
            // parcel never shows "Save" first (see src/services/bookmarkSsr.ts).
            `<div id="root">${appHtml}</div>\n    <script>${ssr.bookmarkPatchScript(parcel.parcelId)}</script>\n    <script>window.__CP_SSR__=${inlineJson({ parcel })}</script>`,
        );
      }
    } catch (err) {
      // Body render failed: the meta tags above still stand and the SPA
      // mounts from scratch exactly as it did before SSR existed.
      console.error('[render-parcel] SSR failed for bbl', bbl, err);
    }
  } else {
    // No parcel to show: generic page, but the canonical must not claim the
    // homepage for a parcel URL.
    html = html.replace(/\s*<link rel="canonical"[^>]*\/?>/i, '');
  }

  res.setHeader('Cache-Control', cache);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(status).send(html);
}
