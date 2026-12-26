// ---------------------------------------------------------------------------
// useSheetFocus (story 33)
// Keyboard and screen reader focus for the sheets (building, Saved Places):
//   - Opening one moves focus to its title, so a screen reader reads it.
//     Landing on a /parcel/{bbl} page doesn't move focus.
//   - Closing one gives focus back to what opened it, or to the search when
//     that's gone. After a tap, the search as a whole gets it and not its
//     field, so a phone's keyboard doesn't pop up.
//   - Escape closes the open sheet through its own Close button, so it counts
//     in analytics the same. An open menu, dialog or tooltip closes first.
// ---------------------------------------------------------------------------

import { useEffect, useRef, type RefObject } from 'react';

const SHEET = '.cp-sheet, .cp-saved-confirm, .cp-saved-confirm-backdrop';
const CLOSES_FIRST = '.cp-saved-confirm, .cx-switcher-card, .cp-suffix-tooltip-content';

const focus = (el: Element | null | undefined) => (el as HTMLElement | null)?.focus({ preventScroll: true });

function isUsable(el: HTMLElement | null): el is HTMLElement {
  return Boolean(el?.isConnected && !(el as HTMLButtonElement).disabled && (el.checkVisibility?.() ?? true));
}

/** key: the open sheet ("p:{bbl}", "u:{bbl}", "saved"), or null. */
export function useSheetFocus(appRef: RefObject<HTMLElement>, key: string | null, landingBbl: string | null): void {
  /** The last control used outside a sheet. */
  const latest = useRef<HTMLElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const byKeyboard = useRef(false);
  const previous = useRef<string | null>(null);
  const landed = useRef(false);

  useEffect(() => {
    const note = (target: EventTarget | null) => {
      const el = (target as Element | null)?.closest?.<HTMLElement>('button, a, input, canvas');
      if (el && !el.closest(SHEET)) latest.current = el;
    };
    const onFocus = (e: FocusEvent) => note(e.target);
    // Safari doesn't focus a button that's tapped or clicked.
    const onClick = (e: MouseEvent) => note(e.target);
    const onPointer = () => {
      byKeyboard.current = false;
      delete document.documentElement.dataset.keyboard;
    };
    const onKey = (e: KeyboardEvent) => {
      byKeyboard.current = true;
      if (e.key === 'Tab') document.documentElement.dataset.keyboard = '';
      if (e.key !== 'Escape' || e.target instanceof HTMLInputElement) return;
      if (document.querySelector(CLOSES_FIRST)) return;
      appRef.current?.querySelector<HTMLElement>('.cp-sheet [data-cp-close]')?.click();
    };
    // Capture: this runs before the menu or tooltip that Escape is closing is gone.
    window.addEventListener('focusin', onFocus, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('focusin', onFocus, true);
      window.removeEventListener('click', onClick, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [appRef]);

  useEffect(() => {
    const was = previous.current;
    previous.current = key;
    if (key === was) return;
    const app = appRef.current;

    if (key) {
      const landing = !landed.current && landingBbl !== null && key.endsWith(landingBbl);
      landed.current = true;
      opener.current = landing ? null : latest.current;
      if (landing) return;
      // Coming back to Saved Places, the list already focused its row.
      if (key === 'saved' && document.activeElement?.closest('.cp-saved-row')) return;
      const title = app?.querySelector<HTMLElement>('.cp-sheet .cp-sheet-address');
      if (title === document.activeElement) title?.blur(); // so the new address is read
      focus(title);
      return;
    }

    let back = opener.current;
    // Markers are rebuilt when the selection changes: find it again.
    const bbl = back?.dataset.bbl;
    if (bbl && !back?.isConnected) back = app?.querySelector<HTMLElement>(`.cp-saved-marker[data-bbl="${bbl}"]`) ?? null;
    if (isUsable(back) && !(back instanceof HTMLInputElement)) focus(back);
    else focus(app?.querySelector(byKeyboard.current ? '.cp-search-input' : '.cp-bottom-bar'));
  }, [appRef, key, landingBbl]);
}
