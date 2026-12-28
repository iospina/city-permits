// ---------------------------------------------------------------------------
// MapView.tsx
// Full-screen Mapbox GL map with GeoJSON-based clustering.
//
// Architecture:
//   - All permit parcels are loaded into a single GeoJSON source with
//     cluster: true.  Mapbox handles the spatial aggregation natively in
//     WebGL — fast even at 50 k+ points.
//
//   - Four layers sit on top of that source:
//       clusters-halo   — outer diffuse ring, ~22% opacity
//       clusters-fill   — inner solid-ish circle, ~65% opacity
//       cluster-count   — white count label centred in the fill circle
//       unclustered-point — individual circle, data-driven: blue / dark-blue
//
//   - The user-location dot is kept as an HTML Marker (single point, not
//     part of permit data).
//
//   - Saved places are HTML Markers too: a round bookmark in the Saved
//     Places colors, never clustered, drawn above the clusters (story 27).
//
//   - Selected state is encoded as a GeoJSON feature property (isSelected: 1)
//     so Mapbox's data-driven paint handles the colour/size change without
//     re-creating any DOM elements.
//
// Deferred (v2 polish pass):
//   - Teardrop SVG sprite to replace circle pins
//   - Heatmap layer at city scale (zoom < 11)
// ---------------------------------------------------------------------------

import { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import type { Parcel } from '../types';
import { createLocationMarkerElement } from '../utils/mapMarkers';
import { track, AnalyticsEvents } from '../services/analytics';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface MapViewProps {
  parcels: Parcel[];
  selectedParcelId: string | null;
  savedParcelIds?: Set<string>;
  /** Saved places drawn as bookmark markers above everything (story 27). */
  savedPlaces?: SavedPlace[];
  userLocation?: [number, number] | null; // [lng, lat]
  /** An address with no permits, so with no point of its own (story 35). */
  searchedPoint?: [number, number] | null;
  onMarkerClick: (parcel: Parcel) => void;
  /** A saved place's bookmark marker was tapped (story 27). */
  onSavedPlaceClick?: (bbl: string) => void;
  /** Exposed so App.tsx can call map.flyTo from search results. */
  onMapReady?: (map: mapboxgl.Map) => void;
}

/** A saved place on the map: where it is and what to call it (story 27). */
export interface SavedPlace {
  bbl: string;
  lng: number;
  lat: number;
  label: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const NYC_CENTER: [number, number] = [-74.006, 40.7128];
const NYC_ZOOM = 12;

const SOURCE_ID = 'parcels';
const LAYER_CLUSTER_HALO  = 'clusters-halo';
const LAYER_CLUSTER_FILL  = 'clusters-fill';
const LAYER_CLUSTER_COUNT = 'cluster-count';
const LAYER_POINTS        = 'unclustered-point';
const SEARCHED_ID         = 'searched-point';

// Point palette: Apple system blue, in light and dark (story 19). Saved
// places are HTML bookmark markers; a cluster holding one is orange (story 27).
// Selected states use Apple's increased-contrast variants of the same hues.
// The basemap follows the system appearance too: Mapbox Light or Dark.
interface MapTheme {
  style: string;
  blue: string;
  blueSelected: string;
  /** Saved orange: clusters holding a saved place (story 27). */
  orange: string;
  stroke: string;
  /** Lets the streets show through; see CLUSTER_COUNT_SIZE before changing it. */
  clusterOpacity: number;
}

const MAP_THEMES: Record<'light' | 'dark', MapTheme> = {
  light: {
    style: 'mapbox://styles/mapbox/light-v11',
    blue: '#007AFF',
    blueSelected: '#0040DD',
    orange: '#FF9500',
    stroke: '#FFFFFF',
    clusterOpacity: 0.75,
  },
  dark: {
    style: 'mapbox://styles/mapbox/dark-v11',
    blue: '#0A84FF',
    blueSelected: '#409CFF',
    orange: '#FF9F0A',
    stroke: '#1C1C1E',
    clusterOpacity: 0.65,
  },
};

/**
 * The clusters' numbers (story 33): white on blue needs 4.5:1 below 18.66px
 * bold, and 3:1 from there. At 19px bold on 75% blue it's 3.1:1, so smaller,
 * lighter or more transparent fails. On orange white is 2:1: those are black.
 */
const CLUSTER_COUNT_SIZE = 19;

const DARK_QUERY = '(prefers-color-scheme: dark)';

function currentScheme(): 'light' | 'dark' {
  return typeof window !== 'undefined' && window.matchMedia?.(DARK_QUERY).matches ? 'dark' : 'light';
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Derive the marker state for a parcel.
 * Four mutually exclusive states drive the data-driven paint expressions:
 *   "selected"       — tapped parcel, not bookmarked
 *   "saved"          — bookmarked, not currently selected
 *   "selected-saved" — tapped AND bookmarked
 *   "default"        — neither
 */
function markerState(
  parcelId: string,
  selectedParcelId: string | null,
  savedParcelIds: Set<string>,
): string {
  const sel   = parcelId === selectedParcelId;
  const saved = savedParcelIds.has(parcelId);
  if (sel && saved) return 'selected-saved';
  if (sel)          return 'selected';
  if (saved)        return 'saved';
  return 'default';
}

/**
 * Build a GeoJSON FeatureCollection from parcels.
 * State is encoded as a string property so Mapbox match expressions
 * can drive colour and size without any DOM manipulation.
 */
function buildGeoJSON(
  parcels: Parcel[],
  selectedParcelId: string | null,
  savedParcelIds: Set<string>,
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: parcels.map((p) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [p.longitude, p.latitude],
      },
      properties: {
        parcelId: p.parcelId,
        state: markerState(p.parcelId, selectedParcelId, savedParcelIds),
      },
    })),
  };
}

function pointGeoJSON(point: [number, number] | null): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: point ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: point } }] : [],
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function MapView({
  parcels,
  selectedParcelId,
  savedParcelIds = new Set<string>(),
  savedPlaces = [],
  onSavedPlaceClick,
  userLocation,
  searchedPoint = null,
  onMarkerClick,
  onMapReady,
}: MapViewProps) {
  const containerRef       = useRef<HTMLDivElement>(null);
  const mapRef             = useRef<mapboxgl.Map | null>(null);
  const locationMarkerRef  = useRef<mapboxgl.Marker | null>(null);

  // Refs so that event handlers registered at load-time always see current props
  const parcelsRef          = useRef<Parcel[]>(parcels);
  const selectedParcelIdRef = useRef<string | null>(selectedParcelId);
  const savedParcelIdsRef   = useRef<Set<string>>(savedParcelIds);
  const onMarkerClickRef    = useRef<(parcel: Parcel) => void>(onMarkerClick);

  // Keep refs in sync on every render
  parcelsRef.current        = parcels;
  selectedParcelIdRef.current = selectedParcelId;
  savedParcelIdsRef.current = savedParcelIds;
  onMarkerClickRef.current  = onMarkerClick;
  const searchedPointRef    = useRef(searchedPoint);
  searchedPointRef.current  = searchedPoint;

  // ---- Initialise map + layers --------------------------------------------
  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN as string | undefined;

    if (!containerRef.current) return;
    if (!token) {
      console.warn('[MapView] Mapbox token not set — map will not load.');
      return;
    }

    mapboxgl.accessToken = token;

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: MAP_THEMES[currentScheme()].style,
      center: NYC_CENTER,
      zoom: NYC_ZOOM,
      // The points are drawn, not elements: search is the way in without a mouse.
      locale: { 'Map.Title': 'Map of construction permits. To find a building, use search.' },
    });

    map.addControl(new mapboxgl.NavigationControl(), 'top-right');

    // Source and layers are (re)added on every style load: the first load,
    // and each switch between the light and dark basemaps (story 19), since
    // setStyle drops custom sources and layers. Click handlers below are
    // bound to layer ids, so they survive the switch.
    const addParcelLayers = () => {
      if (map.getSource(SOURCE_ID)) return;
      const t = MAP_THEMES[currentScheme()];
      // -- GeoJSON source with native Mapbox clustering ----------------------
      map.addSource(SOURCE_ID, {
        type: 'geojson',
        data: buildGeoJSON(parcelsRef.current, selectedParcelIdRef.current, savedParcelIdsRef.current),
        cluster: true,
        clusterMaxZoom: CLUSTER_MAX_ZOOM,  // individual pins appear above zoom 14
        clusterRadius: 50,   // px — controls how aggressively nearby points merge
        // A cluster holding a saved place turns orange, so a saved place is
        // still visible when its marker is inside a dense area (story 27).
        clusterProperties: {
          savedCount: [
            ['+', ['accumulated'], ['get', 'savedCount']],
            ['case', ['in', ['get', 'state'], ['literal', ['saved', 'selected-saved']]], 1, 0],
          ],
        },
      });

      // -- Cluster outer halo (diffuse, ~22% opacity) ------------------------
      // Larger than the fill circle to create a soft glow effect.
      // Three size tiers based on point_count so big clusters read as heavier.
      map.addLayer({
        id: LAYER_CLUSTER_HALO,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': ['case', ['>', ['get', 'savedCount'], 0], t.orange, t.blue],
          'circle-opacity': 0.22,
          'circle-radius': [
            'step', ['get', 'point_count'],
            26,          // radius for count < 10
            10,  34,     // radius for count 10–99
            100, 44,     // radius for count 100+
          ],
        },
      });

      // -- Cluster inner fill -------------------------------------------------
      map.addLayer({
        id: LAYER_CLUSTER_FILL,
        type: 'circle',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': ['case', ['>', ['get', 'savedCount'], 0], t.orange, t.blue],
          'circle-opacity': t.clusterOpacity,
          'circle-radius': [
            'step', ['get', 'point_count'],
            18,
            10,  24,
            100, 32,
          ],
        },
      });

      // -- Cluster count label -----------------------------------------------
      map.addLayer({
        id: LAYER_CLUSTER_COUNT,
        type: 'symbol',
        source: SOURCE_ID,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': '{point_count_abbreviated}',
          'text-font': ['DIN Offc Pro Bold', 'Arial Unicode MS Bold'],
          'text-size': CLUSTER_COUNT_SIZE,
          'text-allow-overlap': true,
        },
        paint: {
          'text-color': ['case', ['>', ['get', 'savedCount'], 0], '#000000', '#ffffff'],
        },
      });

      // -- Individual unclustered points ------------------------------------
      //   selected → larger, darker blue
      //   default  → standard blue
      // Saved parcels stay in the source (clusters count them) but get no
      // dot: their bookmark marker stands in for it (story 27).
      map.addLayer({
        id: LAYER_POINTS,
        type: 'circle',
        source: SOURCE_ID,
        filter: [
          'all',
          ['!', ['has', 'point_count']],
          ['!', ['in', ['get', 'state'], ['literal', ['saved', 'selected-saved']]]],
        ],
        paint: {
          'circle-color': ['match', ['get', 'state'], 'selected', t.blueSelected, t.blue],
          'circle-radius': ['match', ['get', 'state'], 'selected', 9, 6],
          'circle-stroke-width': 2,
          'circle-stroke-color': t.stroke,
          'circle-opacity': 1,
        },
      });

      // -- Searched address with no permits: the selected dot. In its own
      // source, so clusters don't count it and it can't be clicked.
      map.addSource(SEARCHED_ID, { type: 'geojson', data: pointGeoJSON(searchedPointRef.current) });
      map.addLayer({
        id: SEARCHED_ID,
        type: 'circle',
        source: SEARCHED_ID,
        paint: {
          'circle-color': t.blueSelected,
          'circle-radius': 9,
          'circle-stroke-width': 2,
          'circle-stroke-color': t.stroke,
        },
      });
    };
    map.on('style.load', addParcelLayers);

    // Follow the system appearance without a reload.
    const media = window.matchMedia?.(DARK_QUERY);
    const onSchemeChange = () => map.setStyle(MAP_THEMES[currentScheme()].style);
    media?.addEventListener?.('change', onSchemeChange);

    map.on('load', () => {
      track(AnalyticsEvents.MAP_VIEW_LOADED);

      // -- Cluster click: zoom in until the cluster breaks apart -------------
      map.on('click', LAYER_CLUSTER_FILL, (e) => {
        const features = map.queryRenderedFeatures(e.point, {
          layers: [LAYER_CLUSTER_FILL],
        });
        if (!features.length) return;

        const clusterId = features[0].properties?.cluster_id as number;
        const source = map.getSource(SOURCE_ID) as mapboxgl.GeoJSONSource;
        source.getClusterExpansionZoom(clusterId, (err, zoom) => {
          if (err || zoom == null) return;
          const coords = (
            features[0].geometry as GeoJSON.Point
          ).coordinates as [number, number];
          map.easeTo({ center: coords, zoom: zoom + 0.5 });
        });
      });

      // -- Individual point click: open detail sheet ------------------------
      map.on('click', LAYER_POINTS, (e) => {
        const feature = e.features?.[0];
        if (!feature) return;
        const parcelId = feature.properties?.parcelId as string;
        const parcel = parcelsRef.current.find((p) => p.parcelId === parcelId);
        if (parcel) onMarkerClickRef.current(parcel);
      });

      // -- Pointer cursor on hover ------------------------------------------
      const setCursor = (cursor: string) => () => {
        map.getCanvas().style.cursor = cursor;
      };
      map.on('mouseenter', LAYER_CLUSTER_FILL, setCursor('pointer'));
      map.on('mouseleave', LAYER_CLUSTER_FILL, setCursor(''));
      map.on('mouseenter', LAYER_POINTS,       setCursor('pointer'));
      map.on('mouseleave', LAYER_POINTS,       setCursor(''));
    });

    mapRef.current = map;
    onMapReady?.(map);

    return () => {
      media?.removeEventListener?.('change', onSchemeChange);
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Update GeoJSON source when parcels or selection changes ------------
  // Before the style loads there is no source yet, and nothing to do:
  // addParcelLayers creates it from the refs, which hold the latest data.
  // Don't gate this on isStyleLoaded(): it is also false while tiles or a
  // previous setData are loading, after 'load' has already fired, and an
  // update left waiting for that event never ran (a map with no points).
  useEffect(() => {
    const source = mapRef.current?.getSource(SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
    source?.setData(buildGeoJSON(parcels, selectedParcelId, savedParcelIds));
  }, [parcels, selectedParcelId, savedParcelIds]);

  useEffect(() => {
    const source = mapRef.current?.getSource(SEARCHED_ID) as mapboxgl.GeoJSONSource | undefined;
    source?.setData(pointGeoJSON(searchedPoint));
  }, [searchedPoint]);

  // ---- User location marker (HTML Marker — not part of clustering) --------
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (locationMarkerRef.current) {
      locationMarkerRef.current.remove();
      locationMarkerRef.current = null;
    }

    if (userLocation) {
      const el = createLocationMarkerElement();
      locationMarkerRef.current = new mapboxgl.Marker({ element: el, anchor: 'center' })
        .setLngLat(userLocation)
        .addTo(map);
    }
  }, [userLocation]);

  // ---- Saved places: bookmark markers (story 27) ---------------------------
  // HTML markers, so they're never folded into a cluster, sit above the
  // clusters, and carry an accessible label. Rebuilt when the list, the
  // selection or the map changes; cheap at the handful most people save.
  const savedMarkersRef = useRef<{ bbl: string; marker: mapboxgl.Marker }[]>([]);
  const onSavedPlaceClickRef = useRef(onSavedPlaceClick);
  onSavedPlaceClickRef.current = onSavedPlaceClick;
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    savedMarkersRef.current.forEach((m) => m.marker.remove());
    savedMarkersRef.current = savedPlaces.map((place) => {
      const selected = place.bbl === selectedParcelId;
      const el = createSavedMarkerElement(place.label, selected);
      el.dataset.bbl = place.bbl;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSavedPlaceClickRef.current?.(place.bbl);
      });
      el.style.display = 'none'; // until we know it isn't in a cluster
      const marker = new mapboxgl.Marker({ element: el, anchor: 'center' })
        .setLngLat([place.lng, place.lat])
        .addTo(map);
      return { bbl: place.bbl, marker };
    });
    const sync = () => syncSavedMarkerVisibility(map, savedMarkersRef.current, parcelsRef.current);
    sync();
    // Clusters change with zoom, panning (tiles) and new map data.
    map.on('zoomend', sync);
    map.on('moveend', sync);
    map.on('idle', sync);
    return () => {
      map.off('zoomend', sync);
      map.off('moveend', sync);
      map.off('idle', sync);
      savedMarkersRef.current.forEach((m) => m.marker.remove());
      savedMarkersRef.current = [];
    };
  }, [savedPlaces, selectedParcelId]);

  return (
    <div style={{ position: 'absolute', inset: 0, zIndex: 0 }}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
    </div>
  );
}

/** Zoom above which nothing clusters (matches the source's clusterMaxZoom). */
const CLUSTER_MAX_ZOOM = 14;

/**
 * A saved place's bookmark shows only where its own point would: once it's
 * out of any cluster. Until then the orange cluster holding it stands in
 * (story 27). Places not in the map data (no active permits) show from the
 * zoom where single points appear.
 */
export function syncSavedMarkerVisibility(
  map: mapboxgl.Map,
  markers: { bbl: string; marker: mapboxgl.Marker }[],
  parcels: Parcel[],
): void {
  if (!markers.length || !map.getSource(SOURCE_ID)) return;
  const unclustered = new Set(
    map
      .querySourceFeatures(SOURCE_ID, { filter: ['!', ['has', 'point_count']] })
      .map((f) => String(f.properties?.parcelId)),
  );
  const inData = new Set(parcels.map((p) => p.parcelId));
  const singlePointZoom = map.getZoom() > CLUSTER_MAX_ZOOM;
  for (const { bbl, marker } of markers) {
    const visible = inData.has(bbl) ? unclustered.has(bbl) : singlePointZoom;
    marker.getElement().style.display = visible ? '' : 'none';
  }
}

/**
 * A saved place's marker: a round button with a filled bookmark (no check:
 * that's for the list and the sheet), solid orange. Selected: larger,
 * in the colors of the sheet's Saved pill (story 27).
 */
export function createSavedMarkerElement(label: string, selected: boolean): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.setAttribute('role', 'button'); // or Mapbox makes it an image
  el.className = `cp-saved-marker${selected ? ' cp-saved-marker--selected' : ''}`;
  el.setAttribute('aria-label', `Saved place: ${label}`);
  el.title = label;
  const icon = document.createElement('span');
  icon.className = 'material-symbols-outlined';
  icon.setAttribute('aria-hidden', 'true');
  icon.style.fontVariationSettings = "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 20";
  // Plain filled bookmark on the map; the check is for the list and the
  // sheet, where it confirms the save (like Google Maps).
  icon.textContent = 'bookmark';
  el.appendChild(icon);
  return el;
}
