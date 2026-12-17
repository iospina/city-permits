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
import { countNewPermits, latestIssuedDay, markSeen, readSeen, writeSeen } from '../services/savedMeta';
import { isPermitActive } from '../services/permitStatus';

type RowState =
  | { status: 'loading' }
  | { status: 'ok'; parcel: Parcel; newCount: number; seen: string }
  | { status: 'error' };

interface SavedListProps {
  /** Saved BBLs, most recently saved first. */
  savedIds: string[];
  resolveParcel: (bbl: string) => Promise<ParcelResolution>;
  onOpenParcel: (parcel: Parcel, newCount: number) => void;
  /** Save or unsave from the row's bookmark (Google Maps pattern). */
  onToggleSaved: (bbl: string, saved: boolean) => void;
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

export default function SavedList({ savedIds, resolveParcel, onOpenParcel, onToggleSaved, onClose }: SavedListProps) {
  // The rows are the buildings saved when the list opened. Unsaving one
  // empties its bookmark but keeps the row until the list closes, so a
  // second tap undoes it (Google Maps pattern).
  const [rowIds] = useState(savedIds);
  const savedNow = new Set(savedIds);
  const [rows, setRows] = useState<Record<string, RowState>>({});

  // Load each saved building once per opening of the list.
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const bbl of rowIds) {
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
          [bbl]: {
            status: 'ok',
            parcel: res.parcel,
            newCount: countNewPermits(res.parcel, seen),
            seen: seen ?? latestIssuedDay(res.parcel),
          },
        }));
      });
    }
  }, [rowIds, resolveParcel]);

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
          {rowIds.length === 0 ? (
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
              {rowIds.map((bbl) => {
                const row = rows[bbl] ?? { status: 'loading' };
                const parcel = row.status === 'ok' ? row.parcel : undefined;
                const title = rowTitle(bbl, parcel);
                const newCount = row.status === 'ok' ? row.newCount : 0;
                const active = parcel ? activeCount(parcel) : 0;
                const isSaved = savedNow.has(bbl);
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
                      className={`cp-icon-btn cp-saved-toggle${isSaved ? ' cp-saved-toggle--on' : ''}`}
                      aria-pressed={isSaved}
                      aria-label={isSaved ? `Remove ${title} from saved` : `Save ${title}`}
                      title={isSaved ? 'Remove from saved' : 'Save'}
                      onClick={() => {
                        // Re-saving keeps the "new" baseline the row showed.
                        if (!isSaved && row.status === 'ok') writeSeen(bbl, row.seen);
                        onToggleSaved(bbl, !isSaved);
                      }}
                    >
                      <span
                        className="material-symbols-outlined"
                        aria-hidden="true"
                        style={{
                          fontVariationSettings: isSaved
                            ? "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24"
                            : "'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24",
                        }}
                      >
                        bookmark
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
