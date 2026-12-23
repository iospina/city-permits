// Story 29: reading filings. The table first, then DOB, then no cards.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sql = vi.fn();
vi.mock('../lib/db.js', () => ({ sql: (...a: unknown[]) => sql(...a), getPool: vi.fn() }));
const { syncJobFilings, withFilings } = await import('../lib/jobFilings');

const row = (job: string) => ({ job_filing_number: job, permit_status: 'Permit Issued', expired_date: '2099-01-01' }) as never;

beforeEach(() => {
  sql.mockReset();
  vi.restoreAllMocks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('withFilings', () => {
  it('puts each job’s filing on its first permit row only', async () => {
    sql.mockResolvedValueOnce([{ job_number: 'B1' }]);
    const { rows, ok } = await withFilings([row('B1-S1'), row('B1-I1'), row('B2-I1')]);
    expect(ok).toBe(true);
    expect(rows.map((r) => r.job_filing?.job_number)).toEqual(['B1', undefined, undefined]);
  });

  it('asks DOB when the table can’t be read', async () => {
    sql.mockRejectedValueOnce(new Error('relation "job_filings" does not exist'));
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ job_filing_number: 'B1-I1', job_type: 'New Building' }])),
    );
    const { rows, ok } = await withFilings([row('B1-S1')]);
    expect(ok).toBe(true);
    expect(rows[0].job_filing?.job_type).toBe('New Building');
    expect(String(f.mock.calls[0][0])).toContain('starts_with');
  });

  it('older permits: asks DOB only for the jobs the table doesn’t have (story 30)', async () => {
    sql.mockResolvedValue([{ job_number: 'B1' }]);
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(JSON.stringify([{ job_filing_number: 'B2-I1', job_type: 'Alteration' }])),
    );
    const rows = [row('B1-I1'), row('B2-S1')];
    expect((await withFilings(rows)).rows[1].job_filing).toBeUndefined();
    expect(f).not.toHaveBeenCalled();
    const older = await withFilings(rows, { liveForMissing: true });
    expect(older.rows[1].job_filing?.job_type).toBe('Alteration');
    const where = new URL(String(f.mock.calls[0][0])).searchParams.get('$where');
    expect(where).toContain('B2-');
    expect(where).not.toContain('B1-');
  });

  it('keeps the permits when both fail', async () => {
    sql.mockRejectedValueOnce(new Error('down'));
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('down'));
    const rows = [row('B1-S1')];
    expect(await withFilings(rows)).toEqual({ rows, ok: false });
  });
});

it('the sync stops before writing when too few jobs have a filing', async () => {
  await expect(syncJobFilings(new Set(['B1', 'B2']), (async () => [{ job_filing_number: 'B1-I1' }]) as never)).rejects.toThrow(
    /1 of 2 jobs/,
  );
});
