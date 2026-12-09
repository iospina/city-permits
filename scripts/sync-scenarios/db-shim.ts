// Plain-pg stand-in for lib/db.ts, for scenario runs against local Postgres.
import pg from 'pg';
export function getPool() {
  return new pg.Pool({ connectionString: process.env.DATABASE_URL });
}
