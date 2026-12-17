// ---------------------------------------------------------------------------
// useSavedParcels
// The saved list: one source of truth for which parcels are bookmarked.
//
// Storage is unchanged: one localStorage key per saved parcel,
// `cp_saved_<parcelId>` = 'true' (parcelId is the BBL).
//
// The parcel sheet does not keep its own copy of the saved state. It is
// derived from this list by the open parcel's id on every render, so
// switching parcels without closing the sheet can never carry a stale value
// over (the Dec 2026 bug: a useState initialised once on mount).
// ---------------------------------------------------------------------------

import { useCallback, useState } from 'react';
import { clearSavedMeta, markSavedAt } from '../services/savedMeta';

export const SAVED_KEY_PREFIX = 'cp_saved_';

function readSavedIds(): Set<string> {
  try {
    return new Set(
      Object.keys(localStorage)
        .filter((k) => k.startsWith(SAVED_KEY_PREFIX) && localStorage.getItem(k) === 'true')
        .map((k) => k.slice(SAVED_KEY_PREFIX.length)),
    );
  } catch {
    // No localStorage (server render, private mode).
    return new Set();
  }
}

export function useSavedParcels() {
  const [savedParcelIds, setSavedParcelIds] = useState<Set<string>>(readSavedIds);

  const setSaved = useCallback((parcelId: string, saved: boolean) => {
    try {
      if (saved) localStorage.setItem(`${SAVED_KEY_PREFIX}${parcelId}`, 'true');
      else localStorage.removeItem(`${SAVED_KEY_PREFIX}${parcelId}`);
      // Saved buildings list (story 22): when it was saved, for the order;
      // removing a building forgets its list data too.
      if (saved) markSavedAt(parcelId);
      else clearSavedMeta(parcelId);
    } catch {
      // localStorage unavailable (private mode, storage full): keep in memory.
    }
    setSavedParcelIds((prev) => {
      const next = new Set(prev);
      if (saved) next.add(parcelId);
      else next.delete(parcelId);
      return next;
    });
  }, []);

  return { savedParcelIds, setSaved };
}
