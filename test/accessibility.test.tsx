// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 33: usable with a keyboard and a screen reader.
// ---------------------------------------------------------------------------

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'postgres://u:p@localhost/db';
});
vi.mock('../src/services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});
vi.mock('../src/components/MapView', () => ({ default: () => null }));

import App from '../src/App';
import SearchBar from '../src/components/SearchBar';
import { NestedPermitCard } from '../src/components/PermitCard';
import { SAVED_AT_PREFIX } from '../src/services/savedMeta';
import { groupRowsIntoParcels } from '../src/services/parcelGrouping';
import { renderParcelApp } from '../src/entry-server';
import { track, AnalyticsEvents } from '../src/services/analytics';
import type { RawPermitRow, SearchSuggestion } from '../src/types';

const A = '1000010001';
const ROW = {
  borough: 'MANHATTAN', bbl: A, bin: '1000000', house_no: '100', street_name: 'WEST 20 STREET', nta: 'Chelsea',
  community_board: '104', council_district: '3', census_tract: '81', job_filing_number: 'M1-I1', work_permit: 'M1-I1-PL',
  tracking_number: 'T1', sequence_number: '1', permit_status: 'Permit Issued', filing_reason: 'Initial Permit',
  work_type: 'Plumbing', job_description: 'Plumbing work.', issued_date: '2026-01-10T00:00:00.000',
  expired_date: '2030-01-10T00:00:00.000', latitude: '40.742', longitude: '-73.995',
} as unknown as RawPermitRow;

const calls = (name: string) => vi.mocked(track).mock.calls.filter(([n]) => n === name);
const title = () => document.querySelector<HTMLElement>('.cp-sheet-address')!;
const press = (key: string) => fireEvent.keyDown(document.activeElement ?? document.body, { key });

beforeEach(() => {
  localStorage.clear();
  vi.mocked(track).mockClear();
  vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL) =>
    Promise.resolve(new Response(JSON.stringify(String(u).includes(`/api/parcels/${A}`) ? [ROW] : []), { status: 200 }))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('search', () => {
  const S = ['1 Main Street', '2 Main Street', '3 Main Street'].map(
    (a, i) => ({ id: `s${i}`, placeName: `${a}, Brooklyn, New York 11201, United States`, text: a, center: [0, 0] }) as SearchSuggestion,
  );
  const show = (suggestions = S) => {
    const onSelect = vi.fn();
    const ui = (s: SearchSuggestion[]) => (
      <SearchBar query="main" onQueryChange={() => {}} suggestions={s} onSelect={onSelect} onClear={() => {}} loading={false} />
    );
    const r = render(ui(suggestions));
    const input = screen.getByRole('combobox', { name: 'Search an address in NYC' });
    input.focus();
    return { onSelect, input, update: (s: SearchSuggestion[]) => r.rerender(ui(s)) };
  };
  const current = () => screen.getAllByRole('option').map((o) => o.getAttribute('aria-selected') === 'true').indexOf(true);

  it('arrows move through the results, around the ends, and the field says which', () => {
    const { input } = show();
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(current()).toBe(-1);
    press('ArrowDown');
    expect(current()).toBe(0);
    expect(input.getAttribute('aria-activedescendant')).toBe(screen.getAllByRole('option')[0].id);
    press('ArrowUp');
    expect(current()).toBe(2);
    press('ArrowDown');
    expect(current()).toBe(0);
    expect(document.activeElement).toBe(input);
  });

  it('Enter opens the highlighted one, counted like a tap; with none, nothing', () => {
    const { onSelect } = show();
    press('Enter');
    expect(onSelect).not.toHaveBeenCalled();
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(onSelect).toHaveBeenCalledWith(S[1]);
    fireEvent.click(screen.getAllByRole('option')[1]);
    const [byKey, byTap] = calls(AnalyticsEvents.SEARCH_RESULT_SELECTED);
    expect(byKey).toEqual(byTap);
  });

  it('Escape closes the results and keeps the text; an arrow or new results show them', () => {
    const { input, update } = show();
    press('Escape');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect((input as HTMLInputElement).value).toBe('main');
    press('ArrowDown');
    expect(current()).toBe(0);
    press('Escape');
    update(S.slice(0, 1));
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('announces how many there are, and reads the address and where it is', () => {
    const { update } = show();
    expect(screen.getByRole('status').textContent).toBe('3 results');
    expect(screen.getAllByRole('option')[0].textContent).toBe('1 Main Street Brooklyn, New York 11201');
    update(S.slice(0, 1));
    expect(screen.getByRole('status').textContent).toBe('1 result');
    update([]);
    expect(screen.getByRole('status').textContent).toBe('');
  });
});

describe('focus', () => {
  const openSaved = async () => {
    localStorage.setItem(`cp_saved_${A}`, 'true');
    localStorage.setItem(SAVED_AT_PREFIX + A, '2026-12-10T10:00:00Z');
    render(<App />);
    const button = screen.getByLabelText('Saved Places, 1');
    button.focus();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText('100 West 20th St')).toBeTruthy());
    return button;
  };

  it('opening moves it to the title; Escape closes and gives it back, one step at a time', async () => {
    const button = await openSaved();
    expect(document.activeElement).toBe(title());
    expect(title().textContent).toBe('Saved Places');

    fireEvent.click(screen.getByText('100 West 20th St'));
    await waitFor(() => expect(title().textContent).toBe('100 West 20th St'));
    expect(document.activeElement).toBe(title());

    press('Escape'); // back to the list, on the same row
    expect(calls(AnalyticsEvents.PARCEL_SHEET_CLOSED)).toHaveLength(1);
    await waitFor(() => expect(document.activeElement?.className).toBe('cp-saved-row-main'));

    press('Escape'); // back to the map
    expect(document.querySelector('.cp-sheet')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('Escape closes a question first and returns to its button; deleting goes to the title', async () => {
    await openSaved();
    const del = screen.getByLabelText('Delete 100 West 20th St from Places');
    fireEvent.click(del, { detail: 0 });
    press('Escape');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(del);
    expect(title().textContent).toBe('Saved Places');
    fireEvent.click(del, { detail: 0 });
    fireEvent.click(screen.getByText('Delete'));
    expect(document.activeElement).toBe(title());
  });

  it('Escape closes the City Explorer menu, not the sheet, and returns to its button', async () => {
    await openSaved();
    const trigger = screen.getByLabelText('Open City Explorer');
    fireEvent.click(trigger);
    press('Escape');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(title()).toBeTruthy();
  });

  it('landing on a building leaves it alone; closing goes to the search, its field only by keyboard', async () => {
    window.history.replaceState(null, '', `/parcel/${A}`);
    render(<App />);
    await waitFor(() => expect(title()?.textContent).toBe('100 West 20th St'));
    expect(document.activeElement).toBe(document.body);
    expect(document.querySelector('.cp-bottom-bar')!.hasAttribute('inert')).toBe(true);
    fireEvent.pointerDown(screen.getByLabelText('Close'));
    fireEvent.click(screen.getByLabelText('Close'));
    expect(document.activeElement?.className).toBe('cp-bottom-bar');
    expect(document.querySelector('.cp-bottom-bar')!.hasAttribute('inert')).toBe(false);
    cleanup();

    window.history.replaceState(null, '', `/parcel/${A}`);
    render(<App />);
    await waitFor(() => expect(title()?.textContent).toBe('100 West 20th St'));
    press('Escape');
    expect(document.activeElement?.className).toBe('cp-search-input');
  });
});

describe('names and structure', () => {
  it('one main heading, a main area, and sections as headings', () => {
    render(<App />);
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['City Permits']);
    expect(screen.getByRole('main')).toBeTruthy();
    expect(screen.getByRole('search')).toBeTruthy();
    cleanup();
    const html = document.createElement('div');
    html.innerHTML = renderParcelApp(groupRowsIntoParcels([ROW])[0]);
    expect([...html.querySelectorAll('h1')].map((h) => h.textContent)).toEqual(['100 West 20th St']);
    expect([...html.querySelectorAll('h2 .cp-section-title')].map((h) => h.textContent)).toEqual([
      expect.stringContaining("What's Being Built Here"), 'About this Parcel',
    ]);
    expect(html.querySelector('.cp-sheet')!.getAttribute('aria-labelledby')).toBe(html.querySelector('h1')!.id);
  });

  it('Escape hides the permit number’s tooltip', () => {
    const [p] = groupRowsIntoParcels([ROW]);
    render(<NestedPermitCard only permit={p.activePermits[0]} bbl={A} />);
    fireEvent.click(document.querySelector('.cp-suffix-tooltip-trigger')!);
    expect(screen.getByRole('tooltip')).toBeTruthy();
    press('Escape');
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('colors', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/index.css'), 'utf8');
  const [light, dark] = css.split('@media (prefers-color-scheme: dark)');
  type RGB = number[];
  const token = (block: string, name: string): [RGB, number] => {
    const v = block.match(new RegExp(`--cp-${name}: ([^;]+);`))![1];
    if (v.startsWith('#')) return [[1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)), 1];
    const n = v.match(/[\d.]+/g)!.map(Number);
    return [n.slice(0, 3), n[3]];
  };
  const over = ([c, a]: [RGB, number], b: RGB) => c.map((x, i) => x * a + b[i] * (1 - a));
  const lum = (c: RGB) =>
    c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
      .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: RGB, b: RGB) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };

  it.each([['light', light], ['dark', dark]])('text is at least 4.5:1 in %s mode', (_, block) => {
    const surface = token(block, 'surface')[0];
    const card = over(token(block, 'card'), surface);
    const pairs: Array<[string, RGB]> = [
      ['money', card], ['text', card], ['text-2', card], ['text', surface], ['text-2', surface], ['danger', surface],
      ['on-saved-count', token(block, 'marker-saved')[0]],
      ['signed-text', over(token(block, 'signed-bg'), surface)],
      ['saved-text', over(token(block, 'tile-saved'), surface)],
      ['accent-text', over(token(block, 'tile'), surface)],
    ];
    for (const [name, bg] of pairs) expect(ratio(over(token(block, name), bg), bg), name).toBeGreaterThanOrEqual(4.5);
  });
});
