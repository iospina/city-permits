// Story 17: the live DOB NOW lookup survives a rejected app token.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://u:p@localhost/db';
const { fetchDobRowsForBbl } = await import('./parcelData');

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

describe('fetchDobRowsForBbl (story 17)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SOCRATA_APP_TOKEN;
  });

  it('retries once without the token when Socrata rejects it (403)', async () => {
    process.env.SOCRATA_APP_TOKEN = 'bad-token';
    fetchMock
      .mockResolvedValueOnce(new Response('{"message":"Invalid app_token"}', { status: 403, statusText: 'Forbidden' }))
      .mockResolvedValueOnce(ok([{ bbl: '3029770001', work_permit: 'X' }]));
    const rows = await fetchDobRowsForBbl('3029770001');
    expect(rows).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init.headers as Record<string, string>);
    expect(first['X-App-Token']).toBe('bad-token');
    expect(second['X-App-Token']).toBeUndefined();
  });

  it('uses a working token without a second request', async () => {
    process.env.SOCRATA_APP_TOKEN = 'good-token';
    fetchMock.mockResolvedValueOnce(ok([]));
    await fetchDobRowsForBbl('3029770001');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('still throws on other failures, so callers treat them as an outage', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500, statusText: 'Server Error' }));
    await expect(fetchDobRowsForBbl('3029770001')).rejects.toThrow('DOB NOW 500');
  });

  it('asks DOB for the newest permits first', async () => {
    fetchMock.mockResolvedValueOnce(ok([]));
    await fetchDobRowsForBbl('3029770001');
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.get('$order')).toBe('issued_date DESC');
    expect(url.searchParams.get('$where')).toBe("bbl='3029770001'");
  });
});
