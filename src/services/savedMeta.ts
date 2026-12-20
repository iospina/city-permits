// ---------------------------------------------------------------------------
// savedMeta.ts
// Story 22: what the saved buildings list needs besides the bookmark itself.
//
// Saving is unchanged (`cp_saved_<bbl>` = 'true', see useSavedParcels). Two
// more keys per saved parcel, on the device only:
//
//   cp_saved_at_<bbl>  when it was saved (ISO time), to list the most
//                      recently saved first.
//   cp_seen_<bbl>      the newest permit issue day (YYYY-MM-DD) shown the
//                      last time its sheet was open.
//
// "New" counts active permits (story 14 rule) issued after that day. Keeping
// the newest issue day seen, rather than the clock time of the visit, means
// a permit issued earlier today still counts as new when it reaches the app
// in tonight's sync.
// ---------------------------------------------------------------------------

import type { Parcel, Permit } from '../types';
import { isPermitActive } from './permitStatus';

export const SAVED_AT_PREFIX = 'cp_saved_at_';
export const SEEN_PREFIX = 'cp_seen_';
/** Where a saved place is, so its map marker shows without a lookup (story 27). */
export const GEO_PREFIX = 'cp_geo_';

function get(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function set(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the list still works, without order or "New".
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to clean up.
  }
}

function issuedDay(p: Permit): string {
  const day = (p.issuedDate || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
}

/** The newest issue day among all of a parcel's permits, or '' if none. */
export function latestIssuedDay(parcel: Parcel): string {
  let latest = '';
  for (const p of [...parcel.activePermits, ...parcel.permitHistory]) {
    const day = issuedDay(p);
    if (day > latest) latest = day;
  }
  return latest;
}

/** Active permits issued after `seenDay`. No baseline yet means nothing is new. */
export function countNewPermits(parcel: Parcel, seenDay: string | null, now: Date = new Date()): number {
  if (seenDay === null) return 0;
  return [...parcel.activePermits, ...parcel.permitHistory].filter(
    (p) => isPermitActive(p.permitStatus, p.expiredDate, now) && issuedDay(p) > seenDay,
  ).length;
}

export function readSavedAt(bbl: string): string | null {
  return get(SAVED_AT_PREFIX + bbl);
}

export function markSavedAt(bbl: string, now: Date = new Date()): void {
  set(SAVED_AT_PREFIX + bbl, now.toISOString());
}

export function readSeen(bbl: string): string | null {
  return get(SEEN_PREFIX + bbl);
}

/** Records that this parcel's permits have been seen, clearing its "New". */
export function markSeen(parcel: Parcel): void {
  set(SEEN_PREFIX + parcel.bbl, latestIssuedDay(parcel));
}

export function clearSavedMeta(bbl: string): void {
  remove(SAVED_AT_PREFIX + bbl);
  remove(SEEN_PREFIX + bbl);
  remove(GEO_PREFIX + bbl);
}

export interface SavedGeo {
  lng: number;
  lat: number;
  label: string;
}

export function readSavedGeo(bbl: string): SavedGeo | null {
  try {
    const g = JSON.parse(get(GEO_PREFIX + bbl) ?? 'null');
    return g && Number.isFinite(g.lng) && Number.isFinite(g.lat) && typeof g.label === 'string' ? g : null;
  } catch {
    return null;
  }
}

export function writeSavedGeo(bbl: string, geo: SavedGeo): void {
  set(GEO_PREFIX + bbl, JSON.stringify(geo));
}

/** Most recently saved first; parcels saved before story 22 (no date) last. */
export function orderBySavedAt(ids: Iterable<string>, savedAt: (id: string) => string | null = readSavedAt): string[] {
  return [...ids].sort((a, b) => {
    const ta = savedAt(a);
    const tb = savedAt(b);
    if (ta && tb) return tb.localeCompare(ta);
    if (ta) return -1;
    if (tb) return 1;
    return a.localeCompare(b);
  });
}
