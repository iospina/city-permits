// ---------------------------------------------------------------------------
// scripts/sync.ts
// Run the permit sync against the dev database from your terminal.
//
//   npm run db:sync
//   npm run db:sync -- --dry-run   (load and check staging, then drop it;
//                                   the live table is not touched)
//
// Wraps the same runSync() the cron handler calls in production. Useful for
// populating a fresh dev DB and for sanity-checking the sync after schema
// changes without waiting for the daily cron.
// ---------------------------------------------------------------------------

import { runSync } from '../lib/sync';

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Add it to .env.local.');
  }

  const dryRun = process.argv.includes('--dry-run');
  console.info(dryRun ? 'Starting dry run (live table untouched) …' : 'Starting sync …');
  const result = await runSync({ dryRun });
  console.info(
    `Done${dryRun ? ' (dry run)' : ''}. rows=${result.rowsSynced} ` +
      `expected=${result.rowsExpected} pages=${result.pagesFetched} ` +
      `load_ms=${result.loadMs} ms=${result.durationMs}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
