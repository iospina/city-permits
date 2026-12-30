// Story 36: permits that arrive from DOB with an empty BBL.
import { describe, expect, it, vi } from 'vitest';
import { bblFromLot, fillMissingBbls, type PlacedRow } from '../lib/missingBbl';

const lot = (block: string, l: string, rest: PlacedRow = {}): PlacedRow => ({
  borough: 'Brooklyn', block, lot: l, house_no: '21', street_name: 'FREEMAN STREET', bin: '3429387', latitude: '40.7343', longitude: '-73.9600', ...rest,
});
const PLUTO = { bbl: '3025020001.00000000', latitude: '40.7341', longitude: '-73.9612' };
/** older: DOB's permits from before the table; pluto: the city's lots, or null when it's down. */
const fetcher = (older: PlacedRow[] = [], pluto: object[] | null = [PLUTO]) =>
  vi.fn(async (url: URL) => {
    if (!url.pathname.includes('64uk')) return older;
    if (!pluto) throw new Error('down');
    return pluto;
  }) as never;
const none = async () => [];

describe('the BBL out of borough, block and lot', () => {
  it('pads block and lot', () => {
    expect(bblFromLot(lot('2502', '1'))).toBe('3025020001');
    expect(bblFromLot({ borough: 'STATEN ISLAND', block: '2268', lot: '60' })).toBe('5022680060');
  });
  it('is null with a part missing or wrong', () => {
    for (const r of [lot('', '1'), lot('2502', '0'), lot('2502', '12345'), lot('25A', '1'), { block: '1', lot: '2' }]) expect(bblFromLot(r)).toBeNull();
  });
  it("leaves out DOB's test records and stand-in lots, not Queens block 9999", () => {
    expect(bblFromLot({ borough: 'Manhattan', block: '1', lot: '1' })).toBeNull();
    expect(bblFromLot({ borough: 'Manhattan', block: '9999', lot: '1' })).toBeNull();
    expect(bblFromLot({ borough: 'Queens', block: '99999', lot: '1' })).toBeNull();
    expect(bblFromLot({ borough: 'Queens', block: '9999', lot: '1' })).toBe('4099990001');
  });
});

describe('filling them in', () => {
  it('a new lot keeps its address and point; a filled BBL is never touched', async () => {
    const rows = [lot('2502', '1'), lot('2502', '1', { bbl: '3999990009' })];
    expect(await fillMissingBbls(rows, none, fetcher())).toEqual({ permits: 1, lots: 1, newLots: 1 });
    expect(rows[0]).toMatchObject({ bbl: '3025020001', house_no: '21', latitude: '40.7343' });
    expect(rows[1].bbl).toBe('3999990009');
  });

  it("with no point, or one far from the lot, takes the lot's; with neither, none", async () => {
    const rows = [
      lot('2502', '1', { latitude: undefined, longitude: undefined }),
      lot('2502', '1', { latitude: '40.60', longitude: '-73.80' }),
      lot('2503', '9', { latitude: undefined, longitude: undefined }),
    ];
    await fillMissingBbls([rows[0]], none, fetcher());
    await fillMissingBbls([rows[1]], none, fetcher());
    await fillMissingBbls([rows[2]], none, fetcher());
    expect(rows[0].latitude).toBe('40.7341');
    expect(rows[1].longitude).toBe('-73.9612');
    expect(rows[2]).toMatchObject({ bbl: '3025030009', latitude: undefined, longitude: undefined });
  });

  it('PLUTO down: the rest still works', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const rows = [lot('2502', '1')];
    await fillMissingBbls(rows, none, fetcher([], null));
    expect(rows[0]).toMatchObject({ bbl: '3025020001', latitude: '40.7343' });
  });

  it('in a lot the app already shows, takes the place its other permits give it', async () => {
    const known = { bbl: '3025020001', house_no: '209', street_name: 'WEST STREET', bin: '1', nta: 'Greenpoint', latitude: '40.1', longitude: '-73.1' };
    const inTable = [lot('2502', '1'), lot('2502', '1')];
    await fillMissingBbls(inTable, async () => [known], fetcher());
    for (const r of inTable) expect(r).toMatchObject(known);
    // The same when those are older than the table, read from DOB.
    const old = [lot('2502', '1')];
    expect(await fillMissingBbls(old, none, fetcher([known]))).toMatchObject({ newLots: 0 });
    expect(old[0]).toMatchObject(known);
  });

  it("a garage goes under its house when the house is there too", async () => {
    const gar = () => lot('2502', '1', { house_no: '21GAR', bin: '9' });
    const rows = [gar(), gar(), lot('2502', '1')];
    await fillMissingBbls(rows, none, fetcher());
    expect(rows.map((r) => [r.house_no, r.bin])).toEqual(Array(3).fill(['21', '3429387']));
    const alone = [gar()];
    await fillMissingBbls(alone, none, fetcher());
    expect(alone[0].house_no).toBe('21GAR');
  });
});
