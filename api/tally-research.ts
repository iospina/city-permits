// ---------------------------------------------------------------------------
// POST /api/tally-research
// Tally webhook for the research forms of City Permits (2jBP1j) and City
// Budget (aOedKv). Records research_invite_submitted in PostHog (story 12).
//
// Env: TALLY_RESEARCH_SECRET_CP and TALLY_RESEARCH_SECRET_CB, the signing
// secrets of the two webhooks in Tally. Unsigned requests get 401.
// ---------------------------------------------------------------------------

import { eventFromTally, signatureOk } from '../lib/tallyResearch.js';

const POSTHOG_HOST = 'https://us.i.posthog.com';

export async function POST(request: Request): Promise<Response> {
  const raw = await request.text();
  const secrets = [process.env.TALLY_RESEARCH_SECRET_CP, process.env.TALLY_RESEARCH_SECRET_CB];
  if (!signatureOk(raw, request.headers.get('tally-signature'), secrets)) {
    return new Response('invalid signature', { status: 401 });
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response('bad json', { status: 400 });
  }
  const ev = eventFromTally(payload);
  if (!ev) return new Response('skipped', { status: 200 });

  const key = process.env.VITE_POSTHOG_KEY;
  if (!key) return new Response('no posthog key', { status: 500 });
  const res = await fetch(`${POSTHOG_HOST}/i/v0/e/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: key, ...ev }),
  });
  // A non-2xx makes Tally retry the delivery.
  return new Response(res.ok ? 'ok' : 'posthog error', { status: res.ok ? 200 : 502 });
}
