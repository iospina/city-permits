// Story 17: /api/parcels/{bbl} tells an outage (503) from an unknown BBL ([]).
import { describe, expect, it, vi } from 'vitest';

const lookup = vi.fn();
const older = vi.fn();
vi.mock('../lib/parcelData.js', () => ({
  lookupParcelRows: (b: string) => lookup(b),
  fetchOlderDobRows: (b: string) => older(b),
  isValidBbl: (b: string) => /^[1-5]\d{9}$/.test(b),
}));
const filings = vi.fn(async (rows: unknown[]) => ({ rows, ok: true }));
vi.mock('../lib/jobFilings.js', () => ({ withFilings: (r: unknown[]) => filings(r) }));
const { default: handler } = await import('../api/parcels/[bbl]');

function call(bbl: string, extra: Record<string, string> = {}) {
  const res: { statusCode?: number; body?: unknown; headers: Record<string, string> } = { headers: {} };
  const r = {
    setHeader: (k: string, v: string) => { res.headers[k.toLowerCase()] = v; return r; },
    status: (c: number) => { res.statusCode = c; return r; },
    json: (b: unknown) => { res.body = b; return r; },
  };
  return handler({ query: { bbl, ...extra } } as never, r as never).then(() => res);
}

describe('/api/parcels/{bbl} (story 17)', () => {
  it('expired-only parcels return their DOB rows', async () => {
    lookup.mockResolvedValueOnce({ kind: 'expired', rows: [{ bbl: '3029770001' }] });
    const res = await call('3029770001');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([{ bbl: '3029770001' }]);
  });

  it('active parcels carry their filings; unreadable filings are cached only briefly (story 29)', async () => {
    lookup.mockResolvedValue({ kind: 'active', rows: [{ bbl: '4006680005' }] });
    filings.mockResolvedValueOnce({ rows: [{ bbl: '4006680005', job_filing: {} }], ok: true });
    expect((await call('4006680005')).body).toEqual([{ bbl: '4006680005', job_filing: {} }]);
    filings.mockResolvedValueOnce({ rows: [{ bbl: '4006680005' }], ok: false });
    const res = await call('4006680005');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, s-maxage=60');
  });

  it('recent parcels (past permits in the table, story 23) return their rows', async () => {
    lookup.mockResolvedValueOnce({ kind: 'recent', rows: [{ bbl: '1000070035' }] });
    const res = await call('1000070035');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([{ bbl: '1000070035' }]);
  });

  it('a failed DOB lookup is a 503 that is never cached', async () => {
    lookup.mockResolvedValueOnce({ kind: 'error', reason: 'dob' });
    const res = await call('3029770001');
    expect(res.statusCode).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('a BBL that never had permits is still an empty 200', async () => {
    lookup.mockResolvedValueOnce({ kind: 'none' });
    const res = await call('3000000000');
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([]);
    // The app says "no permits" with it, so it's kept only briefly (story 35).
    expect(res.headers['cache-control']).toBe('public, s-maxage=600');
  });

  it('?older=1 returns the DOB permits older than the table window (story 23)', async () => {
    lookup.mockClear();
    older.mockResolvedValueOnce([{ bbl: '1000070035', work_permit: 'A1' }]);
    const res = await call('1000070035', { older: '1' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual([{ bbl: '1000070035', work_permit: 'A1' }]);
    expect(lookup).not.toHaveBeenCalled();
  });

  it('?older=1 is a 503, never cached, when DOB fails', async () => {
    older.mockRejectedValueOnce(new Error('DOB NOW 503'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await call('1000070035', { older: '1' });
    expect(res.statusCode).toBe(503);
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
