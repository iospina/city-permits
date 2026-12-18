// ---------------------------------------------------------------------------
// useSheetHeightVar
// On phones the credit line ("Built by … · Privacy") sits 8px above the open
// sheet. Sheets fit their content (the empty Saved Places list is short), so
// a fixed 65vh left a large gap. This keeps --cp-sheet-h on the app root
// equal to the open sheet's height, and the CSS lifts the credit by it.
// ---------------------------------------------------------------------------

import { useLayoutEffect, type RefObject } from 'react';

export function useSheetHeightVar(appRef: RefObject<HTMLElement>, key: unknown): void {
  useLayoutEffect(() => {
    const app = appRef.current;
    if (!app) return;
    const sheet = app.querySelector<HTMLElement>('.cp-sheet');
    if (!sheet) {
      app.style.removeProperty('--cp-sheet-h');
      return;
    }
    const update = () => app.style.setProperty('--cp-sheet-h', `${sheet.offsetHeight}px`);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(sheet);
    return () => ro.disconnect();
  }, [appRef, key]);
}
