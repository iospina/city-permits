// ---------------------------------------------------------------------------
// ParcelUnavailableSheet.tsx
// The building panel with a message instead of permits. Two cases:
//
// 1. The permits could not be loaded, on /parcel/{bbl} or after a search. On
//    /parcel/{bbl}, the URL stays on the parcel and the visitor can retry; never
//    a redirect to the home map (story 17).
// 2. The address chosen in search has no permits (story 35). It never says
//    there have never been any: DOB NOW doesn't go back that far.
//
// After a search the address is known. Otherwise it comes from NYC Open
// Data PLUTO, asked from the browser: it doesn't depend on the server path
// that just failed. If PLUTO fails too, the sheet names the parcel by its BBL.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState } from 'react';
import { useFitHeight } from '../hooks/useFitHeight';
import { formatStreetAddress } from '../utils/formatters';

const PLUTO_URL = 'https://data.cityofnewyork.us/resource/64uk-42ks.json';
const BOROUGHS: Record<string, string> = {
  '1': 'Manhattan',
  '2': 'Bronx',
  '3': 'Brooklyn',
  '4': 'Queens',
  '5': 'Staten Island',
};

/** "3029770001" -> "Block 2977, Lot 1, Brooklyn" */
export function bblLabel(bbl: string): string {
  const borough = BOROUGHS[bbl.charAt(0)] ?? '';
  const block = Number(bbl.slice(1, 6));
  const lot = Number(bbl.slice(6));
  return `Block ${block}, Lot ${lot}${borough ? `, ${borough}` : ''}`;
}

/** App.tsx also puts them in its live region, for screen readers. */
export const NO_PERMITS = 'No construction permits found here';
export const NOT_LOADED = "This building's permit history couldn't be loaded right now.";

interface Props {
  bbl: string;
  /** From search: "31-48 Crescent St, Astoria, Queens". */
  placeName?: string;
  /** It was checked and has none, instead of failing to load. */
  noPermits?: boolean;
  retrying: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export default function ParcelUnavailableSheet({ bbl, placeName, noPermits = false, retrying, onRetry, onClose }: Props) {
  const sheetRef = useRef<HTMLDivElement>(null);
  useFitHeight(sheetRef); // desktop panel fits its content (story 24)
  const [plutoAddress, setAddress] = useState<string | null>(null);
  const [knownAddress, ...area] = placeName?.split(', ') ?? [];
  const address = knownAddress ?? plutoAddress;

  useEffect(() => {
    if (placeName) return;
    let cancelled = false;
    setAddress(null);
    const url = `${PLUTO_URL}?$select=address&bbl=${encodeURIComponent(bbl)}`;
    fetch(url)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows: Array<{ address?: string }>) => {
        const a = rows?.[0]?.address;
        if (!cancelled && a) setAddress(formatStreetAddress(a));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bbl, placeName]);

  const context = area.length ? area.join(', ') : (BOROUGHS[bbl.charAt(0)] ?? '');

  return (
    <div className="cp-sheet-overlay">
      <div className="cp-sheet" ref={sheetRef} role="region" aria-labelledby="cp-sheet-title">
        <div className="cp-sheet-bar">
          <div className="cp-sheet-title-row">
            <div className="cp-sheet-title-text">
              <h1 className="cp-sheet-address" id="cp-sheet-title" tabIndex={-1}>{address ?? bblLabel(bbl)}</h1>
            </div>
            <button
              className="cp-icon-btn cp-icon-btn--filled"
              data-cp-close=""
              aria-label="Close"
              title="Close"
              onClick={onClose}
            >
              <span className="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          </div>
        </div>
        <div className="cp-sheet-header">
          {address && context && <p className="cp-sheet-context">{context}</p>}
        </div>
        <div className="cp-sheet-content">
          {noPermits ? (
            <div className="cp-section-body cp-no-permits">
              <p className="cp-section-title">{NO_PERMITS}</p>
              <p className="cp-unavailable-text">
                City Permits shows permits from DOB NOW, the city's current system. Older ones may not appear.
              </p>
            </div>
          ) : (
            <div className="cp-section-body cp-unavailable">
              <p className="cp-unavailable-text">{NOT_LOADED}</p>
              <button
                className="cp-filled-btn"
                onClick={onRetry}
                disabled={retrying}
              >
                {retrying ? 'Trying again…' : 'Try again'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
