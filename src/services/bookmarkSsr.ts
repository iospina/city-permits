// ---------------------------------------------------------------------------
// bookmarkSsr.ts
// Deep links (/parcel/{bbl}) arrive server-rendered, and the server can't
// see localStorage, so its HTML always says "Save". Without help, a saved
// parcel would paint "Save" and then flip to "Saved" once JS loads.
//
// api/render-parcel.ts inlines this function right after the server HTML.
// It runs while the page is still parsing, before first paint: if the
// parcel is in the saved list it switches the pill to its saved look. The
// client's first render reads the same list, so the DOM it hydrates already
// matches what React renders: no flicker, no hydration mismatch.
//
// Must stay self-contained (no imports or outer variables): it is
// serialised with Function.prototype.toString. The markup it writes mirrors
// the Save pill in ParcelDetailSheet.tsx; bookmarkSsr.test.tsx checks that
// the patched server HTML equals the client's saved render.
// ---------------------------------------------------------------------------

export function markSavedBookmark(doc: Document, parcelId: string): void {
  try {
    if (window.localStorage.getItem('cp_saved_' + parcelId) !== 'true') return;
  } catch {
    return;
  }
  const pill = doc.querySelector('[data-cp-bookmark]');
  if (!pill) return;
  pill.className = 'cp-pill cp-pill--active';
  pill.setAttribute('aria-pressed', 'true');
  const icon = pill.querySelector('.material-symbols-outlined');
  // Exactly the string React writes for the saved icon, so hydration sees
  // no difference.
  if (icon) {
    icon.setAttribute('style', "font-variation-settings:'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 20");
    // Saved: the filled bookmark with a check.
    icon.textContent = 'bookmark_check';
  }
  const label = pill.lastChild;
  if (label && label.nodeType === 3) label.nodeValue = 'Saved';
}

/** Inline <script> body that runs markSavedBookmark for one parcel. */
export function bookmarkPatchScript(parcelId: string): string {
  const id = JSON.stringify(parcelId).replace(/</g, '\\u003c');
  return `(${markSavedBookmark.toString()})(document, ${id});`;
}
