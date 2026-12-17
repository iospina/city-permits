// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Bookmark state follows the parcel on screen (bug: Dec 2026).
//
// The harness wires the sheet to the saved list exactly as App.tsx does:
// useSavedParcels() owns the list, and the sheet gets
// `saved={savedParcelIds.has(parcel.parcelId)}`. App itself needs Mapbox, so
// it is not mounted here.
// ---------------------------------------------------------------------------

import { StrictMode, useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});

import ParcelDetailSheet from './ParcelDetailSheet';
import { useSavedParcels } from '../hooks/useSavedParcels';
import { groupRowsIntoParcels } from '../services/parcelGrouping';
import { bookmarkPatchScript } from '../services/bookmarkSsr';
import { setHydrating } from '../services/hydration';
import { track, AnalyticsEvents } from '../services/analytics';
import type { Parcel, RawPermitRow } from '../types';

// ---- Fixtures ---------------------------------------------------------------

function parcelFixture(bbl: string, houseNo: string, street: string): Parcel {
  const row = {
    borough: 'Brooklyn',
    bbl,
    bin: '3000000',
    house_no: houseNo,
    street_name: street,
    nta: 'Park Slope',
    job_filing_number: `B0${bbl}-I1`,
    work_permit: `B0${bbl}-I1-GC`,
    permit_status: 'Permit Issued',
    filing_reason: 'Initial Permit',
    work_type: 'General Construction',
    job_description: 'Interior renovation.',
    issued_date: '2026-11-01T00:00:00.000',
    expired_date: '2099-01-01T00:00:00.000',
    latitude: '40.67',
    longitude: '-73.98',
  } as unknown as RawPermitRow;
  return groupRowsIntoParcels([row])[0];
}

const A = parcelFixture('3010180080', '423', '11TH STREET'); // saved
const B = parcelFixture('3009950028', '448', '6TH STREET'); //  not saved

// ---- Harness: App's wiring --------------------------------------------------

let openParcel: (p: Parcel | null) => void = () => {};

function Harness({ initial }: { initial: Parcel | null }) {
  const { savedParcelIds, setSaved } = useSavedParcels();
  const [selected, setSelected] = useState<Parcel | null>(initial);
  openParcel = setSelected;
  return selected ? (
    <ParcelDetailSheet
      parcel={selected}
      source="map"
      saved={savedParcelIds.has(selected.parcelId)}
      onClose={() => setSelected(null)}
      onBookmarkToggle={setSaved}
    />
  ) : null;
}

const pill = () => document.querySelector('[data-cp-bookmark]') as HTMLButtonElement;
const shown = () => ({
  label: pill().textContent?.replace(/bookmark(_check)?/, '').trim(),
  // Saved: filled bookmark with a check. Not saved: outlined bookmark.
  icon: pill().querySelector('.material-symbols-outlined')?.textContent,
  pressed: pill().getAttribute('aria-pressed'),
  active: pill().classList.contains('cp-pill--active'),
});
const SAVED = { label: 'Saved', icon: 'bookmark_check', pressed: 'true', active: true };
const NOT_SAVED = { label: 'Save', icon: 'bookmark', pressed: 'false', active: false };

/** Every label the pill shows from now on, to catch a one-frame flicker. */
function recordLabels(): string[] {
  const seen: string[] = [];
  const mo = new MutationObserver(() => {
    const p = pill();
    if (p) seen.push(p.textContent?.replace(/bookmark(_check)?/, '').trim() ?? '');
  });
  mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  return seen;
}

function open(p: Parcel | null) {
  act(() => openParcel(p));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem(`cp_saved_${A.parcelId}`, 'true');
  vi.mocked(track).mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

// ---- Scenarios ----------------------------------------------------------------

describe('Parcel bookmark state reflects the parcel being viewed', () => {
  it('switching from a saved parcel to an unsaved one', () => {
    render(<StrictMode><Harness initial={A} /></StrictMode>);
    expect(shown()).toEqual(SAVED);
    const labels = recordLabels();
    open(B);
    expect(shown()).toEqual(NOT_SAVED);
    expect(labels).not.toContain('Saved');
  });

  it('switching from an unsaved parcel to a saved one', () => {
    render(<StrictMode><Harness initial={B} /></StrictMode>);
    expect(shown()).toEqual(NOT_SAVED);
    const labels = recordLabels();
    open(A);
    expect(shown()).toEqual(SAVED);
    expect(labels).not.toContain('Save');
  });

  it('opening after closing the sheet: each sheet is right on first render', () => {
    render(<StrictMode><Harness initial={A} /></StrictMode>);
    open(null);
    expect(pill()).toBeNull();

    let labels = recordLabels();
    open(B);
    expect(shown()).toEqual(NOT_SAVED);
    expect(labels.every((l) => l === 'Save')).toBe(true);

    labels = recordLabels();
    open(A);
    expect(shown()).toEqual(SAVED);
    expect(labels).not.toContain('Save');
  });

  it('toggling only affects the current parcel', () => {
    render(<StrictMode><Harness initial={B} /></StrictMode>);
    fireEvent.click(pill());
    expect(shown()).toEqual(SAVED);
    expect(localStorage.getItem(`cp_saved_${B.parcelId}`)).toBe('true');

    open(A);
    expect(shown()).toEqual(SAVED);
    open(B);
    expect(shown()).toEqual(SAVED);

    // Unsaving B leaves A saved.
    fireEvent.click(pill());
    expect(shown()).toEqual(NOT_SAVED);
    open(A);
    expect(shown()).toEqual(SAVED);
    expect(localStorage.getItem(`cp_saved_${A.parcelId}`)).toBe('true');
    expect(localStorage.getItem(`cp_saved_${B.parcelId}`)).toBeNull();
  });

  it('analytics: exactly one event per toggle, with the bbl on screen', () => {
    render(<StrictMode><Harness initial={B} /></StrictMode>);
    const bookmarkEvents = () =>
      vi.mocked(track).mock.calls.filter(([name]) =>
        name === AnalyticsEvents.PARCEL_BOOKMARKED ||
        name === AnalyticsEvents.PARCEL_BOOKMARK_REMOVED,
      );

    fireEvent.click(pill()); // save B
    expect(bookmarkEvents()).toEqual([
      [AnalyticsEvents.PARCEL_BOOKMARKED, { parcelId: B.parcelId, bbl: B.bbl }],
    ]);

    vi.mocked(track).mockClear();
    open(A);
    fireEvent.click(pill()); // unsave A
    expect(bookmarkEvents()).toEqual([
      [AnalyticsEvents.PARCEL_BOOKMARK_REMOVED, { parcelId: A.parcelId, bbl: A.bbl }],
    ]);
  });

  it('deep link: a saved parcel shows "Saved" from first paint, no flicker, no mismatch', async () => {
    // 1. Server render: the server has no saved list, so it says "Save".
    localStorage.clear();
    const serverHtml = renderToString(<StrictMode><Harness initial={A} /></StrictMode>);
    localStorage.setItem(`cp_saved_${A.parcelId}`, 'true');

    // 2. The browser parses the HTML, then the inline script runs before
    //    first paint (as api/render-parcel.ts emits it).
    const container = document.createElement('div');
    container.id = 'root';
    container.innerHTML = serverHtml;
    document.body.appendChild(container);
    expect(shown()).toEqual(NOT_SAVED); // what the server sent
    new Function(bookmarkPatchScript(A.parcelId))();
    expect(shown()).toEqual(SAVED); // what is first painted

    // 3. Hydration must keep it: no label change and no recoverable error.
    //    The hydration flag is set and cleared as main.tsx and App.tsx do.
    const labels = recordLabels();
    const onRecoverableError = vi.fn();
    const patchedPill = pill();
    setHydrating(true);
    await act(async () => {
      hydrateRoot(container, <StrictMode><Harness initial={A} /></StrictMode>, {
        onRecoverableError,
      });
    });
    setHydrating(false);
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(pill()).toBe(patchedPill); // hydrated in place, not re-created
    expect(shown()).toEqual(SAVED);
    expect(labels).not.toContain('Save');

    // The patched DOM matches what the client renders for a saved parcel.
    const icon = pill().querySelector('.material-symbols-outlined') as HTMLElement;
    const client = document.createElement('div');
    client.innerHTML = renderToString(
      <ParcelDetailSheet parcel={A} source="share_link" saved onClose={() => {}} />,
    );
    const clientPill = client.querySelector('[data-cp-bookmark]') as HTMLElement;
    const clientIcon = clientPill.querySelector('.material-symbols-outlined') as HTMLElement;
    expect(pill().className).toBe(clientPill.className);
    expect(icon.style.fontVariationSettings).toBe(clientIcon.style.fontVariationSettings);
  });

  it('deep link: an unsaved parcel is left as the server rendered it', () => {
    localStorage.clear();
    const container = document.createElement('div');
    container.innerHTML = renderToString(<Harness initial={B} />);
    document.body.appendChild(container);
    new Function(bookmarkPatchScript(B.parcelId))();
    expect(shown()).toEqual(NOT_SAVED);
  });
});
