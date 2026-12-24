// Story 23: parcels with only past permits stay in Google.
import { describe, expect, it, vi } from 'vitest';

process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://u:p@localhost/db';

const dbRows = vi.fn();
vi.mock('../lib/db.js', () => ({
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => dbRows(strings.join('?'), values),
  getPool: () => {
    throw new Error('no pool in tests');
  },
}));

const { fetchPage, syncWhere } = await import('../lib/sync');
const { classifyDbRows, isIndexable, lookupParcelRows } = await import('../lib/parcelData');
const { default: sitemap } = await import('../api/sitemap');

const NOW = new Date('2026-12-17T15:00:00Z');
const row = (issued: string, expires: string, status = 'Permit Issued') => ({
  bbl: '3029770001',
  permit_status: status,
  issued_date: `${issued}T00:00:00.000`,
  expired_date: `${expires}T00:00:00.000`,
});

describe('nightly sync loads active permits plus the last 2 years', () => {
  it('asks DOB for active permits, or any permit issued since the window started', () => {
    expect(syncWhere('2026-12-17')).toBe(
      "(permit_status='Permit Issued' AND (expired_date IS NULL OR expired_date >= '2026-12-17')) " +
        "OR issued_date >= '2024-12-17'",
    );
  });
});

it('the nightly sync keeps the cost, which DOB calls estimated_job_costs', async () => {
  const fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(new Response(JSON.stringify([{ bbl: '4005680043', estimated_job_costs: '250000' }, { bbl: '1' }])));
  const [withCost, without] = await fetchPage('x', 0);
  expect(withCost.estimated_job_cost).toBe('250000');
  expect(without.estimated_job_cost).toBeUndefined();
  fetchSpy.mockRestore();
});

describe('parcel lookup: active, recent, expired', () => {
  it('a parcel with any active permit is active', () => {
    expect(classifyDbRows([row('2026-01-05', '2026-06-01'), row('2026-11-01', '2027-03-01')], NOW)).toBe('active');
  });

  it('a parcel whose table rows are all past is recent, and indexed when one was issued in the window', () => {
    const rows = [row('2025-03-10', '2026-03-10'), row('2026-02-01', '2026-11-04', 'Signed-off')];
    expect(classifyDbRows(rows, NOW)).toBe('recent');
    expect(isIndexable({ kind: 'recent', rows } as never, NOW)).toBe(true);
  });

  it('a row that left the window since the last sync is not indexed', () => {
    const rows = [row('2024-12-16', '2026-12-16')];
    expect(isIndexable({ kind: 'recent', rows } as never, NOW)).toBe(false);
  });

  it('older history read live from DOB, outages and unknown BBLs stay noindex', () => {
    expect(isIndexable({ kind: 'expired', rows: [row('2026-01-01', '2026-06-01')] } as never, NOW)).toBe(false);
    expect(isIndexable({ kind: 'error', reason: 'dob' }, NOW)).toBe(false);
    expect(isIndexable({ kind: 'none' }, NOW)).toBe(false);
    expect(isIndexable({ kind: 'active', rows: [] }, NOW)).toBe(true);
  });

  it('reads recent parcels from the table, without asking DOB', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    dbRows.mockResolvedValueOnce([row('2025-03-10', '2026-03-10')]);
    const result = await lookupParcelRows('3029770001');
    expect(result.kind).toBe('recent');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe('sitemap', () => {
  function call(page?: string) {
    const res: { statusCode?: number; body?: string; headers: Record<string, string> } = { headers: {} };
    const r = {
      setHeader: (k: string, v: string) => { res.headers[k.toLowerCase()] = v; return r; },
      status: (c: number) => { res.statusCode = c; return r; },
      send: (b: string) => { res.body = b; return r; },
    };
    const req = { query: page ? { page } : {}, headers: { host: 'citypermits.vercel.app' } };
    return sitemap(req as never, r as never).then(() => res);
  }

  it('lists parcels active today or with a permit issued since the window started', async () => {
    dbRows.mockResolvedValueOnce([{ bbl: '3029770001', lastmod: '2026-02-01' }]);
    const res = await call();
    const [query, values] = dbRows.mock.calls.at(-1)!;
    expect(query).toMatch(/BOOL_OR\(permit_status = 'Permit Issued'/);
    expect(values).toContain(historyStart());
    expect(res.body).toContain('<loc>https://citypermits.vercel.app/parcel/3029770001</loc><lastmod>2026-02-01</lastmod>');
  });

  it('splits into a sitemap index above 50,000 parcels', async () => {
    const many = Array.from({ length: 63_000 }, (_, i) => ({ bbl: String(3000000000 + i), lastmod: '2026-01-01' }));
    dbRows.mockResolvedValueOnce(many);
    const res = await call();
    expect(res.body).toContain('<sitemapindex');
    expect(res.body).toContain('/sitemap-2.xml');
    expect(res.body).not.toContain('/sitemap-3.xml');
  });
});

function historyStart(): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  return `${Number(today.slice(0, 4)) - 2}${today.slice(4)}`.replace('-02-29', '-02-28');
}
