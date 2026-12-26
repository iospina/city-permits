// ---------------------------------------------------------------------------
// ParcelUnavailableSheet.tsx
// Shown on /parcel/{bbl} when the parcel's permits could not be loaded (the
// server's live DOB NOW lookup failed or timed out). The URL stays on the
// parcel and the visitor can retry; never a redirect to the home map
// (story 17).
//
// The address comes from NYC Open Data PLUTO, asked from the browser: it
// doesn't depend on the server path that just failed. If PLUTO fails too, the
// sheet names the parcel by its BBL.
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

interface Props {
  bbl: string;
  retrying: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export default function ParcelUnavailableSheet({ bbl, retrying, onRetry, onClose }: Props) {
  const sheetRef = useRef<HTMLDivElement>(null);
  useFitHeight(sheetRef); // desktop panel fits its content (story 24)
  const [address, setAddress] = useState<string | null>(null);

  useEffect(() => {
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
  }, [bbl]);

  const borough = BOROUGHS[bbl.charAt(0)] ?? '';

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
          {address && borough && <p className="cp-sheet-context">{borough}</p>}
        </div>
        <div className="cp-sheet-content">
          <div className="cp-section-body cp-unavailable" role="status">
            <p className="cp-unavailable-text">
              This building's permit history couldn't be loaded right now.
            </p>
            <button
              className="cp-filled-btn"
              onClick={onRetry}
              disabled={retrying}
            >
              {retrying ? 'Trying again…' : 'Try again'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
