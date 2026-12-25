// ---------------------------------------------------------------------------
// SavedList (story 22)
// Every saved building in one list: address, neighborhood and borough,
// active permits, and a "new" tag for permits issued since the building's
// sheet was last open. Phone: bottom sheet. Desktop: left side panel. Same
// shell, title bar and tokens as the parcel sheet.
// ---------------------------------------------------------------------------

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Parcel } from '../types';
import type { ParcelResolution } from '../hooks/useParcels';
import { formatBorough, formatStreetAddress } from '../utils/formatters';
import { findVenueAliasByBbl } from '../services/venueAliases';
import { countNewPermits, markSeen, readSeen } from '../services/savedMeta';
import { isPermitActive } from '../services/permitStatus';
import { useFitHeight } from '../hooks/useFitHeight';

type RowState =
  | { status: 'loading' }
  | { status: 'ok'; parcel: Parcel; newCount: number }
  | { status: 'error' };

interface SavedListProps {
  /** Saved BBLs, most recently saved first. */
  savedIds: string[];
  resolveParcel: (bbl: string) => Promise<ParcelResolution>;
  onOpenParcel: (parcel: Parcel, newCount: number) => void;
  /** Unsaves a place, after "Delete from Places?" is confirmed. */
  onDelete: (bbl: string) => void;
  onClose: () => void;
  /** Holds the list's scroll position across openings (story 28). */
  scrollRef?: { current: number };
  /** The place whose sheet just closed: its row gets focus back (story 33). */
  returnToBbl?: string | null;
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

export default function SavedList({
  savedIds,
  resolveParcel,
  onOpenParcel,
  onDelete,
  onClose,
  scrollRef,
  returnToBbl = null,
}: SavedListProps) {
  // The rows are the places saved when the list opened. Deleting one (after
  // confirming) takes its row out right away, like Apple Maps.
  const [rowIds, setRowIds] = useState(savedIds);
  const [rows, setRows] = useState<Record<string, RowState>>({});

  // Load each saved place once per opening of the list. A row that failed
  // to load retries when tapped.
  const requested = useRef(new Set<string>());
  const load = useCallback(
    (bbl: string) => {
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
          },
        }));
      });
    },
    [resolveParcel],
  );
  useEffect(() => {
    for (const bbl of rowIds) {
      if (requested.current.has(bbl)) continue;
      requested.current.add(bbl);
      load(bbl);
    }
  }, [rowIds, load]);

  const sheetRef = useRef<HTMLDivElement>(null);
  useFitHeight(sheetRef); // desktop panel fits its content (story 24)

  // Back to where the list was scrolled (story 28). Rows load and lay out
  // over a few frames, so keep setting it for up to a second, until it
  // holds or the person scrolls themselves.
  useEffect(() => {
    const el = sheetRef.current;
    const target = scrollRef?.current ?? 0;
    if (!el || target <= 0) return;
    let frame = 0;
    let raf = 0;
    let stopped = false;
    const stop = () => {
      stopped = true;
    };
    el.addEventListener('wheel', stop, { passive: true });
    el.addEventListener('touchstart', stop, { passive: true });
    const step = () => {
      if (stopped) return;
      el.scrollTop = target;
      if (Math.abs(el.scrollTop - target) <= 1 && frame > 10) return;
      if (++frame < 60) raf = requestAnimationFrame(step);
    };
    step();
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('wheel', stop);
      el.removeEventListener('touchstart', stop);
    };
    // Once per opening of the list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Back from a place's sheet: its row, once it has loaded, unless the person
  // has moved on.
  const returned = useRef(!returnToBbl);
  const returnReady = returnToBbl ? rows[returnToBbl]?.status !== 'loading' && Boolean(rows[returnToBbl]) : false;
  useEffect(() => {
    if (returned.current || !returnReady) return;
    returned.current = true;
    const active = document.activeElement;
    if (active && active !== document.body && !active.classList.contains('cp-sheet-address')) return;
    sheetRef.current
      ?.querySelector<HTMLElement>(`.cp-saved-row[data-bbl="${returnToBbl}"] .cp-saved-row-main`)
      ?.focus({ preventScroll: true });
  }, [returnReady, returnToBbl]);

  const [scrolled, setScrolled] = useState(false);

  // "Delete from Places?" confirmation, anchored to the row's bookmark.
  const [confirmBbl, setConfirmBbl] = useState<string | null>(null);
  const confirmByKeyboard = useRef(false);
  const deleteBtnRef = useRef<HTMLButtonElement>(null);
  // The popover renders in document.body, positioned from the bookmark
  // button, so the panel (which fits its content and clips) can't hide it.
  // It opens below the button, or above when there isn't room.
  const anchorRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; right: number } | null>(null);
  useLayoutEffect(() => {
    if (!confirmBbl) {
      setPopoverPos(null);
      return;
    }
    const place = () => {
      const anchor = anchorRef.current;
      const pop = popoverRef.current;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const h = pop?.offsetHeight ?? 0;
      const below = r.bottom - 6;
      const top = below + h > window.innerHeight - 8 ? Math.max(8, r.top - h + 6) : below;
      setPopoverPos({ top, right: Math.max(8, window.innerWidth - r.right + 4) });
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [confirmBbl]);
  useEffect(() => {
    if (!confirmBbl) return;
    // Keyboard users land on Delete; a tap doesn't draw a focus ring.
    if (confirmByKeyboard.current) deleteBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setConfirmBbl(null);
      anchorRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirmBbl]);

  return (
    <div className="cp-sheet-overlay">
      <div
        className="cp-sheet cp-saved-list"
        ref={sheetRef}
        role="region"
        aria-label="Saved Places"
        onScroll={() => {
          const top = sheetRef.current?.scrollTop ?? 0;
          if (scrollRef) scrollRef.current = top;
          setScrolled(top > 0);
        }}
      >
        <div className={`cp-sheet-bar${scrolled ? ' cp-sheet-bar--scrolled' : ''}`}>
          <div className="cp-sheet-title-row">
            <div className="cp-sheet-title-text">
              <h1 className="cp-sheet-address" id="cp-sheet-title" tabIndex={-1}>Saved Places</h1>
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

        <div className="cp-sheet-content cp-saved-content">
          {rowIds.length === 0 ? (
            <div className="cp-saved-empty" role="status">
              <span className="material-symbols-outlined cp-saved-empty-icon" aria-hidden="true">
                bookmark
              </span>
              <p className="cp-saved-empty-title">No saved places yet</p>
              <p className="cp-saved-empty-text">
                Places you save appear here. Open one on the map and tap Save to add it.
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
                return (
                  <li key={bbl} className="cp-saved-row" data-bbl={bbl}>
                    <button
                      className="cp-saved-row-main"
                      disabled={row.status === 'loading'}
                      onClick={() => {
                        if (parcel) onOpenParcel(parcel, newCount);
                        else if (row.status === 'error') load(bbl);
                      }}
                    >
                      <span className="cp-saved-row-title">{title}</span>
                      {parcel && <span className="cp-saved-row-context">{contextLine(parcel)}</span>}
                      <span className="cp-saved-row-meta">
                        {row.status === 'error'
                          ? "Couldn't load this place. Tap to try again."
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
                      className="cp-icon-btn cp-saved-toggle cp-saved-toggle--on"
                      aria-haspopup="dialog"
                      aria-label={`Delete ${title} from Places`}
                      title="Delete from Places"
                      onClick={(e) => {
                        confirmByKeyboard.current = e.detail === 0;
                        anchorRef.current = e.currentTarget;
                        setConfirmBbl(bbl);
                      }}
                    >
                      {/* Saved: filled bookmark with a check inside (Google Maps). */}
                      <span
                        className="material-symbols-outlined"
                        aria-hidden="true"
                        style={{ fontVariationSettings: "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24" }}
                      >
                        bookmark_check
                      </span>
                    </button>
                    {confirmBbl === bbl &&
                      createPortal(
                      <>
                        <button
                          className="cp-saved-confirm-backdrop"
                          aria-label="Cancel"
                          tabIndex={-1}
                          onClick={() => setConfirmBbl(null)}
                        />
                        <div
                          ref={popoverRef}
                          className="cp-saved-confirm"
                          role="dialog"
                          aria-label="Delete from Places?"
                          style={
                            popoverPos
                              ? { top: popoverPos.top, right: popoverPos.right }
                              : { visibility: 'hidden' }
                          }
                        >
                          <p className="cp-saved-confirm-title">Delete from Places?</p>
                          <button
                            ref={deleteBtnRef}
                            className="cp-saved-confirm-delete"
                            onClick={() => {
                              setConfirmBbl(null);
                              // Its row is gone: focus the list's title.
                              sheetRef.current?.querySelector<HTMLElement>('.cp-sheet-address')?.focus({ preventScroll: true });
                              setRowIds((ids) => ids.filter((id) => id !== bbl));
                              onDelete(bbl);
                            }}
                          >
                            Delete
                          </button>
                        </div>
                      </>,
                      document.body,
                    )}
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
