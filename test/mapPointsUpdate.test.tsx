// @vitest-environment jsdom
// The parcels can arrive while the map is still loading something, after its
// 'load' event: the points have to be drawn anyway.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  handlers: {} as Record<string, (() => void)[]>,
  sources: {} as Record<string, { data: any; setData: (d: any) => void }>,
}));
vi.mock('mapbox-gl', () => {
  class Map {
    on(name: string, a: unknown) {
      if (typeof a === 'function') (h.handlers[name] ??= []).push(a as () => void);
    }
    once = this.on;
    off() {}
    addControl() {}
    addLayer() {}
    addSource(id: string, spec: { data: any }) {
      h.sources[id] = { data: spec.data, setData(d) { this.data = d; } };
    }
    getSource(id: string) { return h.sources[id]; }
    // Tiles are always still loading.
    isStyleLoaded() { return false; }
    getZoom() { return 15; }
    querySourceFeatures() { return []; }
    remove() {}
  }
  class NavigationControl {}
  class Marker {}
  return { default: { Map, NavigationControl, Marker, accessToken: '' } };
});
vi.mock('../src/services/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/analytics')>()),
  track: vi.fn(),
}));

import MapView from '../src/components/MapView';
import type { Parcel } from '../src/types';

const parcel = {
  parcelId: '4006680005', bbl: '4006680005', address: '35-10 Steinway St', borough: 'Queens',
  latitude: 40.75, longitude: -73.92, activePermits: [], permitHistory: [],
} as unknown as Parcel;
const fire = (name: string) => act(() => h.handlers[name]?.forEach((f) => f()));
const points = () => h.sources.parcels.data.features.length;
const view = (parcels: Parcel[]) => <MapView parcels={parcels} selectedParcelId={null} onMarkerClick={() => {}} />;

beforeEach(() => {
  h.handlers = {};
  h.sources = {};
  vi.stubEnv('VITE_MAPBOX_ACCESS_TOKEN', 'pk.test');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('map points', () => {
  it('are drawn when the parcels arrive after the map loaded, even if it is still loading tiles', () => {
    const { rerender } = render(view([]));
    fire('style.load');
    fire('load');
    expect(points()).toBe(0);
    rerender(view([parcel]));
    expect(points()).toBe(1);
  });

  it('are drawn when the parcels arrive before the style', () => {
    const { rerender } = render(view([]));
    rerender(view([parcel]));
    fire('style.load');
    expect(points()).toBe(1);
  });
});
