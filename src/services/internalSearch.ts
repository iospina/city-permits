// ---------------------------------------------------------------------------
// internalSearch.ts
// Client wrapper around /api/search: buildings in our permits table by house
// number, for when that's all that has been typed ("75", "31-48"). useSearch
// decides when to call it.
// ---------------------------------------------------------------------------

import type { SearchSuggestion } from '../types';

/** A house number and nothing else, with or without Queens' hyphen. */
export function isHouseNumberQuery(query: string): boolean {
  return /^\d{1,6}(-\d{0,4})?$/.test(query.trim());
}

/** Throws when the lookup fails, which isn't "no results". */
export async function fetchHouseNumberSuggestions(query: string): Promise<SearchSuggestion[]> {
  const res = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}`);
  if (!res.ok) throw new Error(`/api/search ${res.status}`);
  return (await res.json()) as SearchSuggestion[];
}
