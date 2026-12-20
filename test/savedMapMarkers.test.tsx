// @vitest-environment jsdom
// Story 27: saved places shown on the map with the bookmark.
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('mapbox-gl', () => ({ default: {} }));

import { createSavedMarkerElement } from '../src/components/MapView';
import { useSavedPlaces } from '../src/hooks/useSavedPlaces';
import { GEO_PREFIX, clearSavedMeta } from '../src/services/savedMeta';
import type { Parcel } from '../src/types';

const parcel = (bbl: string, lng: number, lat: number, address: string) =>
  ({ bbl, parcelId: bbl, longitude: lng, latitude: lat, displayAddress: address, activePermits: [], permitHistory: [] }) as unknown as Parcel;

afterEach(() => localStorage.clear());

describe('bookmark marker', () => {
  it('is a button with the filled bookmark-with-check and the address as its label', () => {
    const el = createSavedMarkerElement('281 11th Ave', false);
    expect(el.tagName).toBe('BUTTON');
    expect(el.getAttribute('aria-label')).toBe('Saved place: 281 11th Ave');
    expect(el.className).toBe('cp-saved-marker');
    const icon = el.querySelector('.material-symbols-outlined') as HTMLElement;
    expect(icon.textContent).toBe('bookmark_check');
    expect(icon.style.fontVariationSettings).toContain("'FILL' 1");
  });

  it('shows the selected state, still with the bookmark', () => {
    const el = createSavedMarkerElement('281 11th Ave', true);
    expect(el.className).toBe('cp-saved-marker cp-saved-marker--selected');
    expect(el.textContent).toBe('bookmark_check');
  });
});

describe('where saved places are', () => {
  it('uses parcels already loaded, without a lookup, and remembers where they are', () => {
    const resolve = vi.fn();
    const { result } = renderHook(() =>
      useSavedPlaces(new Set(['1006740001']), [parcel('1006740001', -74.004, 40.75, '281 11TH AVENUE')], resolve),
    );
    expect(result.current).toEqual([{ bbl: '1006740001', lng: -74.004, lat: 40.75, label: '281 11th Ave' }]);
    expect(resolve).not.toHaveBeenCalled();
    expect(localStorage.getItem(GEO_PREFIX + '1006740001')).toContain('-74.004');
  });

  it('looks up a saved place that isn’t loaded (no active permits, or off screen), once', async () => {
    const resolve = vi.fn().mockResolvedValue({ status: 'ok', parcel: parcel('1000070035', -74.011, 40.703, '54 PEARL STREET') });
    const { result, rerender } = renderHook(({ ids }) => useSavedPlaces(ids, [], resolve), {
      initialProps: { ids: new Set(['1000070035']) },
    });
    await waitFor(() => expect(result.current).toHaveLength(1));
    expect(result.current[0].label).toBe('54 Pearl St');
    rerender({ ids: new Set(['1000070035']) });
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('labels padded DOB street names with single spaces', () => {
    const { result } = renderHook(() =>
      useSavedPlaces(new Set(['1011190008']), [parcel('1011190008', -73.98, 40.77, '77 WEST   66 STREET')], vi.fn()),
    );
    expect(result.current[0].label).not.toMatch(/\s{2}/);
  });

  it('shows remembered places right away on the next visit', () => {
    localStorage.setItem(GEO_PREFIX + '1000070035', JSON.stringify({ lng: -74.011, lat: 40.703, label: '54 Pearl St' }));
    const resolve = vi.fn();
    const { result } = renderHook(() => useSavedPlaces(new Set(['1000070035']), [], resolve));
    expect(result.current).toHaveLength(1);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('removing a place takes its marker away and forgets where it was', () => {
    const p = parcel('1006740001', -74.004, 40.75, '281 11TH AVENUE');
    const { result, rerender } = renderHook(({ ids }) => useSavedPlaces(ids, [p], vi.fn()), {
      initialProps: { ids: new Set(['1006740001']) },
    });
    expect(result.current).toHaveLength(1);
    act(() => clearSavedMeta('1006740001'));
    rerender({ ids: new Set<string>() });
    expect(result.current).toHaveLength(0);
    expect(localStorage.getItem(GEO_PREFIX + '1006740001')).toBeNull();
  });
});
