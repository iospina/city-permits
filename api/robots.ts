// ---------------------------------------------------------------------------
// /robots.txt  (vercel.json rewrites to here)
// Allows everything and points crawlers at the sitemap on SITE_URL.
// ---------------------------------------------------------------------------

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getSiteUrl } from '../lib/site.js';

export default function handler(req: VercelRequest, res: VercelResponse) {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? 'https';
  const host =
    (req.headers['x-forwarded-host'] as string | undefined) ??
    (req.headers.host as string | undefined);
  const site = getSiteUrl(host ? `${proto}://${host}` : undefined);

  res.setHeader('Cache-Control', 'public, s-maxage=86400');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res
    .status(200)
    .send(`User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`);
}
