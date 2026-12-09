// ---------------------------------------------------------------------------
// @ts-nocheck: run with tsx after ./prepare.sh; not part of the app build.
// scripts/sync-scenarios/run.mts
// Exercises lib/sync.ts against live DOB NOW with injected failures, writing
// to a THROWAWAY local Postgres, never Neon. Not part of the build.
//
// Setup (once): a local Postgres with db/schema.sql applied, seeded with
// a small "broken" table, e.g. 1,901 rows. Then, from this folder:
//   ./prepare.sh && npm i --no-save pg tsx
//   DATABASE_URL=postgresql://postgres@localhost:5433/t npx tsx run.mts <mode>
//
// Modes and the expected outcome:
//   dropped  first page's download is cut mid-body ("terminated") -> retried, swap
//   partial  DOB returns 1,901 rows                               -> abort, live untouched
//   down     DOB answers 503 to everything                        -> abort, live untouched
//   retry    first request 503, then DOB recovers                 -> swap
//
// The sync module is loaded with lib/db.ts swapped for ./db-shim.ts (plain
// pg), since the Neon driver only speaks to Neon.
// ---------------------------------------------------------------------------
if (/neon\.tech/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing to run scenarios against Neon");
const mode = process.argv[2];
const realFetch = globalThis.fetch;
let calls = 0;
globalThis.fetch = (async (input: any, init: any) => {
  calls++;
  const u = String(input);
  if (mode === 'retry' && calls === 1) return new Response('down', { status: 503, statusText: 'Service Unavailable' });
  if (mode === 'down') return new Response('down', { status: 503, statusText: 'Service Unavailable' });
  if (mode === 'partial' && u.includes('%24offset')) {
    const r = await realFetch(input, init); const rows = await r.json();
    return new Response(JSON.stringify(rows.slice(0, 1901)), { status: 200 });
  }
  if (mode === 'dropped' && u.includes('%24offset') && !(globalThis as any).__dropped) {
    (globalThis as any).__dropped = true;
    const enc = new TextEncoder();
    const body = new ReadableStream({ start(c) { c.enqueue(enc.encode('[{"bbl":"1')); c.error(new TypeError('terminated')); } });
    return new Response(body, { status: 200 });
  }
  return realFetch(input, init);
}) as typeof fetch;
const { runSync } = await import('./sync.under-test.ts');
const t = Date.now();
try { console.log('OK', JSON.stringify(await runSync())); }
catch (e) { console.log('ABORT', (e as Error).message); }
console.log('calls', calls, 'secs', Math.round((Date.now()-t)/1000));
