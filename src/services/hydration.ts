// ---------------------------------------------------------------------------
// hydration.ts
// Server-rendered /parcel/{bbl} pages ship the open parcel sheet as HTML plus
// the parcel itself as JSON (window.__CP_SSR__). main.tsx hydrates on top of
// that markup instead of replacing it.
//
// During that first client render, components must produce exactly what the
// DOM holds. The one browser-only value in the sheet, the saved state, is
// written into the DOM before first paint by src/services/bookmarkSsr.ts, so
// the client can read it from the saved list right away. `isHydrating()`
// stays available for anything else that must wait; App clears the flag
// once the first commit is done.
// ---------------------------------------------------------------------------

import type { Parcel } from '../types';

export interface SsrPayload {
  parcel: Parcel;
}

declare global {
  interface Window {
    __CP_SSR__?: SsrPayload;
  }
}

let hydrating = false;

export function isHydrating(): boolean {
  return hydrating;
}

export function setHydrating(value: boolean): void {
  hydrating = value;
}

/** The server-rendered parcel, if this page load came with one. */
export function readSsrPayload(): SsrPayload | null {
  if (typeof window === 'undefined') return null;
  return window.__CP_SSR__ ?? null;
}
