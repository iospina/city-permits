// ---------------------------------------------------------------------------
// useSavedPlaces (story 27)
// Where each saved place is and what to call it, for its bookmark marker on
// the map. Saved places can be anywhere, and can have no active permits, so
// they aren't always among the parcels loaded for the map: those come from
// the place's own lookup, once, and are remembered in localStorage.
// ---------------------------------------------------------------------------

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Parcel } from '../types';
import type { ParcelResolution } from './useParcels';
import type { SavedPlace } from '../components/MapView';
import { readSavedGeo, writeSavedGeo, type SavedGeo } from '../services/savedMeta';
import { findVenueAliasByBbl } from '../services/venueAliases';
import { formatStreetAddress } from '../utils/formatters';

export function placeLabel(bbl: string, parcel: Parcel): string {
  // DOB pads some street names ("WEST   66 STREET"); one space for the label.
  return findVenueAliasByBbl(bbl)?.name ?? formatStreetAddress(parcel.displayAddress).replace(/\s+/g, ' ').trim();
}

function geoOf(bbl: string, parcel: Parcel): SavedGeo | null {
  if (!Number.isFinite(parcel.longitude) || !Number.isFinite(parcel.latitude)) return null;
  if (parcel.longitude === 0 && parcel.latitude === 0) return null;
  return { lng: parcel.longitude, lat: parcel.latitude, label: placeLabel(bbl, parcel) };
}

export function useSavedPlaces(
  savedIds: Set<string>,
  loaded: Parcel[],
  resolve: (bbl: string) => Promise<ParcelResolution>,
): SavedPlace[] {
  // Places looked up in this session, by BBL.
  const [found, setFound] = useState<Record<string, SavedGeo>>({});
  // Each place is looked up at most once per session, whatever re-renders.
  const requested = useRef(new Set<string>());

  const loadedByBbl = useMemo(() => {
    const m = new Map<string, Parcel>();
    for (const p of loaded) if (savedIds.has(p.bbl)) m.set(p.bbl, p);
    return m;
  }, [loaded, savedIds]);

  useEffect(() => {
    for (const bbl of savedIds) {
      const parcel = loadedByBbl.get(bbl);
      if (parcel) {
        const g = geoOf(bbl, parcel);
        if (g) writeSavedGeo(bbl, g);
        continue;
      }
      if (requested.current.has(bbl) || readSavedGeo(bbl)) continue;
      requested.current.add(bbl);
      resolve(bbl).then((r) => {
        if (r.status === 'error') requested.current.delete(bbl); // retry on a later change
        if (r.status !== 'ok') return;
        const g = geoOf(bbl, r.parcel);
        if (!g) return;
        writeSavedGeo(bbl, g);
        setFound((f) => ({ ...f, [bbl]: g }));
      });
    }
  }, [savedIds, loadedByBbl, resolve]);

  return useMemo(() => {
    const places: SavedPlace[] = [];
    for (const bbl of savedIds) {
      const parcel = loadedByBbl.get(bbl);
      const g = (parcel && geoOf(bbl, parcel)) || found[bbl] || readSavedGeo(bbl);
      if (g) places.push({ bbl, lng: g.lng, lat: g.lat, label: g.label });
    }
    return places;
  }, [savedIds, loadedByBbl, found]);
}
