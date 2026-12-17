// ---------------------------------------------------------------------------
// useFitHeight (story 24)
// On desktop the side panels (parcel sheet, Saved Places, unavailable
// parcel) are only as tall as their content, up to the window minus the
// panel's 16px top and bottom margins; past that the content scrolls inside.
// Height changes animate with the app's standard curve (300ms,
// cubic-bezier(0.4, 0, 0.2, 1)), or instantly with reduced motion. On the
// phone the hook does nothing and the bottom sheet keeps its CSS heights.
//
// CSS can't animate to height: auto in Safari, so the panel's height is
// set here: the sum of its children's heights, watched with ResizeObserver.
// On desktop .cp-sheet-content doesn't flex-grow, so the sum is the
// content's own height and not the panel's.
// ---------------------------------------------------------------------------

import { useLayoutEffect, type RefObject } from 'react';

export const DESKTOP_QUERY = '(min-width: 768px)';
const MARGIN = 16; // top and bottom, as .cp-sheet-overlay on desktop
const TRANSITION = 'height 300ms cubic-bezier(0.4, 0, 0.2, 1)';

/** The panel height for a given content height and window height. */
export function fitHeight(contentHeight: number, borders: number, windowHeight: number): number {
  return Math.min(Math.ceil(contentHeight + borders), windowHeight - 2 * MARGIN);
}

export function useFitHeight(sheetRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || typeof window === 'undefined' || !window.matchMedia) return;
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let first = true;

    const apply = () => {
      if (!desktop.matches) {
        sheet.style.height = '';
        sheet.style.transition = '';
        first = true;
        return;
      }
      let content = 0;
      for (const child of Array.from(sheet.children)) content += (child as HTMLElement).offsetHeight;
      const borders = sheet.offsetHeight - sheet.clientHeight;
      // First fit on open: no animation, the panel slides in at its size.
      sheet.style.transition = first || reduced.matches ? 'none' : TRANSITION;
      sheet.style.height = `${fitHeight(content, borders, window.innerHeight)}px`;
      first = false;
    };

    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => apply());
    const observeChildren = () => {
      if (!ro) return;
      ro.disconnect();
      for (const child of Array.from(sheet.children)) ro.observe(child);
    };
    const mo = new MutationObserver(() => {
      observeChildren();
      apply();
    });

    observeChildren();
    mo.observe(sheet, { childList: true });
    apply();
    window.addEventListener('resize', apply);
    desktop.addEventListener?.('change', apply);

    return () => {
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', apply);
      desktop.removeEventListener?.('change', apply);
      sheet.style.height = '';
      sheet.style.transition = '';
    };
  }, [sheetRef]);
}
