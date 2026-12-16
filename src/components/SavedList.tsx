// ---------------------------------------------------------------------------
// SavedList (story 22)
// Every saved building in one list: address, neighborhood and borough,
// active permits, and a "new" tag for permits issued since the building's
// sheet was last open. Phone: bottom sheet. Desktop: left side panel. Same
// shell, title bar and tokens as the parcel sheet.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState } from 'react';
import type { Parcel } from '../types';
import type { ParcelResolution } from '../hooks/useParcels';
import { formatBorough, formatStreetAddress } from '../utils/formatters';
import { findVenueAliasByBbl } from '../services/venueAliases';
import { countNewPermits, markSeen, readSeen } from '../services/savedMeta';
import { isPermitActive } from '../services/permitStatus';

type RowState =
  | { status: 'loading' }
  | { status: 'ok'; parcel: Parcel; newCount: number }
  | { status: 'error' };

interface SavedListProps {
  /** Saved BBLs, most recently saved first. */
  savedIds: string[];
  resolveParcel: (bbl: string) => Promise<ParcelResolution>;
  onOpenParcel: (parcel: Parcel, newCount: number) => void;
  onRemove: (bbl: string) => void;
  onClose: () => void;
}

function activeCount(parcel: Parcel, now = new Date()): number {
  return [...parcel.activePermits, ...parcel.permitHistory].filter((p) =>
    isPermitActive(p.permitStatus, p.expiredDate, now),
  ).length;
}

function rowTitle(bbl: string, parcel?: Parcel): string {
  const alias = findVenueAliasByBbl(bbl);
  if (alias) return alias.name;
  return parcel ? formatStreetAddress(parcel.displayAddress) : 'Loading…';
}

function contextLine(parcel: Parcel): string {
  return [parcel.nta, parcel.borough].filter(Boolean).map((s) => formatBorough(s)).join(', ');
}

export default function SavedList({ savedIds, resolveParcel, onOpenParcel, onRemove, onClose }: SavedListProps) {
  const [rows, setRows] = useState<Record<string, RowState>>({});

  // Load each saved building once per opening of the list.
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const bbl of savedIds) {
      if (requested.current.has(bbl)) continue;
      requested.current.add(bbl);
      setRows((r) => ({ ...r, [bbl]: { status: 'loading' } }));
      resolveParcel(bbl).then((res) => {
        if (res.status !== 'ok') {
          setRows((r) => ({ ...r, [bbl]: { status: 'error' } }));
          return;
        }
        const seen = readSeen(bbl);
        // Saved before story 22: start counting from now, so nothing old reads as new.
        if (seen === null) markSeen(res.parcel);
        setRows((r) => ({
          ...r,
          [bbl]: { status: 'ok', parcel: res.parcel, newCount: countNewPermits(res.parcel, seen) },
        }));
      });
    }
  }, [savedIds, resolveParcel]);

  const sheetRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  return (
    <div className="cp-sheet-overlay">
      <div
        className="cp-sheet cp-saved-list"
        ref={sheetRef}
        role="region"
        aria-label="Saved buildings"
        onScroll={() => setScrolled((sheetRef.current?.scrollTop ?? 0) > 0)}
      >
        <div className={`cp-sheet-bar${scrolled ? ' cp-sheet-bar--scrolled' : ''}`}>
          <div className="cp-sheet-title-row">
            <div className="cp-sheet-title-text">
              <h2 className="cp-sheet-address">Saved</h2>
            </div>
            <button
              className="cp-icon-btn cp-icon-btn--filled"
              aria-label="Close"
              title="Close"
              onClick={onClose}
            >
              <span className="material-symbols-outlined">close</span>
            </button>
          </div>
        </div>

        <div className="cp-sheet-content cp-saved-content">
          {savedIds.length === 0 ? (
            <div className="cp-saved-empty" role="status">
              <span className="material-symbols-outlined cp-saved-empty-icon" aria-hidden="true">
                bookmark
              </span>
              <p className="cp-saved-empty-title">No saved buildings yet</p>
              <p className="cp-saved-empty-text">
                Buildings you save appear here. Open a building on the map and tap Save to add it.
              </p>
            </div>
          ) : (
            <ul className="cp-saved-rows">
              {savedIds.map((bbl) => {
                const row = rows[bbl] ?? { status: 'loading' };
                const parcel = row.status === 'ok' ? row.parcel : undefined;
                const title = rowTitle(bbl, parcel);
                const newCount = row.status === 'ok' ? row.newCount : 0;
                const active = parcel ? activeCount(parcel) : 0;
                return (
                  <li key={bbl} className="cp-saved-row">
                    <button
                      className="cp-saved-row-main"
                      disabled={!parcel}
                      onClick={() => parcel && onOpenParcel(parcel, newCount)}
                    >
                      <span className="cp-saved-row-title">{title}</span>
                      {parcel && <span className="cp-saved-row-context">{contextLine(parcel)}</span>}
                      <span className="cp-saved-row-meta">
                        {row.status === 'error'
                          ? "Couldn't load this building"
                          : parcel
                            ? active === 0
                              ? 'No active permits'
                              : `${active} active permit${active === 1 ? '' : 's'}`
                            : ''}
                        {newCount > 0 && (
                          <span className="cp-saved-new">{newCount} new</span>
                        )}
                      </span>
                    </button>
                    <button
                      className="cp-icon-btn cp-saved-remove"
                      aria-label={`Remove ${title} from saved`}
                      title="Remove from saved"
                      onClick={() => onRemove(bbl)}
                    >
                      <span className="material-symbols-outlined" aria-hidden="true">
                        bookmark_remove
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
