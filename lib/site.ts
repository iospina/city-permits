// ---------------------------------------------------------------------------
// lib/site.ts
// Single source for the public origin used in every absolute URL the server
// emits (canonical, sitemap, robots, OG). Set SITE_URL in Vercel; changing
// the domain is then an env change, not a code change.
//
// Fallback: Vercel's own VERCEL_PROJECT_PRODUCTION_URL system variable, so a
// deployment without SITE_URL still points at the project's production
// domain instead of a hardcoded string. Local dev falls back to the request.
// ---------------------------------------------------------------------------

let warned = false;

export function getSiteUrl(requestOrigin?: string): string {
  const explicit = process.env.SITE_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, '');

  if (!warned) {
    warned = true;
    console.warn('[site] SITE_URL is not set; falling back');
  }

  const vercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (vercelProd) return `https://${vercelProd.replace(/\/+$/, '')}`;

  if (requestOrigin) return requestOrigin.replace(/\/+$/, '');
  throw new Error('SITE_URL is not set');
}
