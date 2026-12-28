// ---------------------------------------------------------------------------
// geosearch.ts
// Address suggestions from NYC GeoSearch, the Department of City Planning's
// address service (https://geosearch.planninglabs.nyc/). Free, no key, only
// the five boroughs, and every address comes with its lot number (BBL), so a
// suggestion opens its own building and not the nearest one (story 34).
//
// What we fix on top of it:
//   - One building comes back under each of its names ("100 B'WAY", "100
//     BROADWAY", "31-48 GARAGE CRESCENT STREET"): one suggestion per lot.
//   - It ranks "270 EASTERN PARKWAY" over "270 PARK AVENUE" for "270 Park":
//     streets that start with what was typed go first.
//   - It fills in with other house numbers ("169 1/2 MAINE STREET" for
//     "1 Main"): those are left out.
//   - It also has named buildings, with no house number: left out, this is an
//     address search.
// ---------------------------------------------------------------------------

import type { SearchSuggestion } from '../types';
import { formatStreetAddress } from '../utils/formatters';

const AUTOCOMPLETE = 'https://geosearch.planninglabs.nyc/v2/autocomplete';
/** Asked for before cleaning up; 270 Park Ave is about the tenth for "270 Park". */
const REQUEST_SIZE = 40;
const MAX_SUGGESTIONS = 5;
const TIMEOUT_MS = 5_000;

interface GeoSearchFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    name?: string;
    housenumber?: string;
    street?: string;
    neighbourhood?: string;
    borough?: string;
    addendum?: { pad?: { bbl?: string } };
  };
}

const expand = (s: string) => s.replace(/\bB'?WAY\b/gi, 'BROADWAY').replace(/\s+/g, ' ').trim();
const words = (s: string) => expand(s).toLowerCase().replace(/[^a-z0-9\s-]/g, '').split(' ').filter(Boolean);
/** "31-48" and "3148" are the same house. */
const house = (s: string) => s.toLowerCase().replace(/-/g, '');

/** The house number typed and the rest, or null when it doesn't start with one. */
function parseQuery(query: string): { houses: string[]; street: string[] } | null {
  const [first, ...rest] = words(query);
  if (!first || !/^\d+(-\d+)?[a-z]?$/.test(first) || rest.length === 0) return null;
  // "5 av": a street, not house number 5.
  if (rest.length === 1 && /^(av|ave|avenue|st|street)$/.test(rest[0])) return null;
  // "166 12 jamaica" is 166-12 Jamaica; "100 42 street" is number 100.
  const joined = /^\d+$/.test(rest[0]) ? [house(first + rest[0])] : [];
  return { houses: [house(first), ...joined], street: rest };
}

/** 0: the street starts with the words typed; 1: with their beginnings; 2: neither. */
function rank(street: string, typed: string[]): number {
  const own = words(street);
  if (typed.every((w, i) => own[i] === w)) return 0;
  if (typed.every((w, i) => own[i]?.startsWith(w))) return 1;
  return 2;
}

/** GeoSearch's answer as the suggestions we show. */
export function toSuggestions(features: GeoSearchFeature[], query: string): SearchSuggestion[] {
  const typed = parseQuery(query);
  const found = features.flatMap((f) => {
    const p = f.properties ?? {};
    const bbl = p.addendum?.pad?.bbl;
    const center = f.geometry?.coordinates;
    if (!p.housenumber || !p.street || !center || !/^[1-5]\d{9}$/.test(bbl ?? '')) return [];
    if (typed && !typed.houses.includes(house(p.housenumber))) return [];
    const street = expand(p.street);
    const text = formatStreetAddress(`${p.housenumber} ${street}`);
    // "Manhattan, Manhattan" says nothing more.
    const area = p.neighbourhood && p.neighbourhood !== p.borough ? [p.neighbourhood] : [];
    return [{
      rank: typed ? rank(street, typed.street) : 0,
      suggestion: {
        id: `bbl:${bbl}`,
        bbl: bbl!,
        placeName: [text, ...area, p.borough].filter(Boolean).join(', '),
        text,
        center,
      },
    }];
  });
  const seen = new Set<string>();
  return found
    .sort((a, b) => a.rank - b.rank) // stable: GeoSearch's order within each
    .map((f) => f.suggestion)
    .filter((s) => !seen.has(s.bbl) && seen.add(s.bbl))
    .slice(0, MAX_SUGGESTIONS);
}

/** Throws when the service fails or takes too long, which isn't "no results". */
export async function searchAddresses(query: string, signal: AbortSignal): Promise<SearchSuggestion[]> {
  const url = new URL(AUTOCOMPLETE);
  url.searchParams.set('text', query);
  url.searchParams.set('size', String(REQUEST_SIZE));
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop);
  const timer = setTimeout(stop, TIMEOUT_MS);
  try {
    const res = await fetch(url.toString(), { signal: controller.signal });
    if (!res.ok) throw new Error(`GeoSearch ${res.status}`);
    const data = (await res.json()) as { features?: GeoSearchFeature[] };
    if (!Array.isArray(data.features)) throw new Error('GeoSearch returned no features list');
    return toSuggestions(data.features, query);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}
