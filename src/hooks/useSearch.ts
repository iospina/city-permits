// ---------------------------------------------------------------------------
// useSearch.ts
// Address suggestions as the user types, debounced. Three sources:
//
//   1. NYC GeoSearch (services/geosearch.ts): every address in the city.
//   2. Our venue aliases (services/venueAliases.ts): "Brooklyn Mirage" isn't
//      an address, so it goes on top as its building.
//   3. A house number alone ("75", "31-48"): GeoSearch has nothing useful for
//      it, so it comes from our own permits (services/internalSearch.ts).
//
// All of them carry the lot number, which is what opens the building.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useState } from 'react';
import type { SearchSuggestion } from '../types';
import { findVenueAlias } from '../services/venueAliases';
import { searchAddresses } from '../services/geosearch';
import { fetchHouseNumberSuggestions, isHouseNumberQuery } from '../services/internalSearch';
import { formatStreetAddress } from '../utils/formatters';

const DEBOUNCE_MS = 300;
const MAX_SUGGESTIONS = 8;
/** Shorter than this it's still being typed: no "not found" yet. */
const MIN_LENGTH_FOR_MESSAGE = 3;

export const NO_RESULTS = 'No New York City addresses found';
export const SEARCH_DOWN = "Search isn't working right now. Try again in a moment.";

interface UseSearchResult {
  query: string;
  setQuery: (q: string) => void;
  suggestions: SearchSuggestion[];
  /** Why there are no suggestions, or null. */
  message: string | null;
  clearSearch: () => void;
  loading: boolean;
}

function aliasSuggestion(query: string): SearchSuggestion[] {
  const alias = findVenueAlias(query);
  if (!alias) return [];
  return [{
    id: `bbl:${alias.bbl}`,
    bbl: alias.bbl,
    placeName: `${formatStreetAddress(alias.displayAddress)}, ${alias.borough}`,
    text: alias.name,
    center: alias.center,
  }];
}

export function useSearch(): UseSearchResult {
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const text = query.trim();
    setMessage(null);
    setLoading(false);
    if (!text) {
      setSuggestions([]);
      return;
    }

    // A newer query cancels this one, so a late answer can't replace it.
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      const numberOnly = isHouseNumberQuery(text);
      let failed = false;
      const found = await (numberOnly ? fetchHouseNumberSuggestions(text) : searchAddresses(text, controller.signal)).catch(
        () => {
          failed = true;
          return [] as SearchSuggestion[];
        },
      );
      if (controller.signal.aborted) return;

      const seen = new Set<string>();
      const all = [...aliasSuggestion(text), ...found]
        .filter((s) => !seen.has(s.bbl) && seen.add(s.bbl))
        .slice(0, MAX_SUGGESTIONS);
      setSuggestions(all);
      if (all.length === 0) {
        if (failed) setMessage(SEARCH_DOWN);
        // A number alone isn't an address yet.
        else if (!numberOnly && text.length >= MIN_LENGTH_FOR_MESSAGE) setMessage(NO_RESULTS);
      }
      setLoading(false);
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const clearSearch = useCallback(() => {
    setQuery('');
    setSuggestions([]);
  }, []);

  return { query, setQuery, suggestions, message, clearSearch, loading };
}
