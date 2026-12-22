// Plain-pg stand-in for lib/db.ts, for scenario runs against local Postgres.
import pg from 'pg';
export function getPool() {
  return new pg.Pool({ connectionString: process.env.DATABASE_URL });
}
/** Same shape as Neon's tagged template: resolves to the rows. */
export async function sql(strings: TemplateStringsArray, ...values: unknown[]) {
  const pool = getPool();
  try {
    return (await pool.query(strings.reduce((q, s, i) => `${q}$${i}${s}`), values)).rows;
  } finally {
    await pool.end();
  }
}
