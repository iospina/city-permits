// ---------------------------------------------------------------------------
// App.tsx
// Root component. Wires together map, search, parcel detail sheet, and the
// map controls (bottom bar on mobile / floating elements on desktop).
// ---------------------------------------------------------------------------

import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import type { Map as MapboxMap } from 'mapbox-gl';
import type { Parcel, SearchSuggestion } from './types';
import { useParcels } from './hooks/useParcels';
import { useSearch } from './hooks/useSearch';
import { fetchLot } from './services/lots';
import MapView from './components/MapView';
import SearchBar from './components/SearchBar';
import ParcelUnavailableSheet, { NO_PERMITS, NOT_LOADED, boroughOf } from './components/ParcelUnavailableSheet';
import ParcelDetailSheet from './components/ParcelDetailSheet';
import CityExplorerSwitcher from './components/CityExplorerSwitcher';
import type { Bbox } from './services/dataService';
import { setHydrating } from './services/hydration';
import { useSavedParcels } from './hooks/useSavedParcels';
import SavedList from './components/SavedList';
import { useSheetHeightVar } from './hooks/useSheetHeightVar';
import { useSheetFocus } from './hooks/useSheetFocus';
import { useSavedPlaces } from './hooks/useSavedPlaces';
import { markSeen, orderBySavedAt } from './services/savedMeta';
import { track, AnalyticsEvents } from './services/analytics';

/**
 * Debounce delay before turning a moveend into a bbox refetch. Long enough
 * to coalesce rapid panning into a single request, short enough that the
 * permits show up before the user starts wondering where they are.
 */
const BBOX_DEBOUNCE_MS = 300;

// ---------------------------------------------------------------------------
// Geolocation + URL types
// ---------------------------------------------------------------------------

type LocateState = 'idle' | 'loading' | 'denied';

/**
 * Source of the parcel-detail-sheet open. Drives the `entry_source` field
 * on PostHog's `parcel_detail_viewed` event so we can tell apart how the
 * user got here (clicked a marker / picked a search result / arrived via
 * a shared deep link).
 */
type SheetSource = 'search' | 'map' | 'share_link' | 'saved_list';

/** Parse "/parcel/{bbl}" out of a pathname. Returns null for any other path. */
function parseParcelBblFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/parcel\/(\d{10})\/?$/);
  return m ? m[1] : null;
}

// ---------------------------------------------------------------------------
// App component
// ---------------------------------------------------------------------------

interface AppProps {
  /**
   * Parcel rendered on the server for a /parcel/{bbl} page. When present the
   * sheet starts open on the first render, so the client's first render
   * matches the server HTML and hydrates it instead of replacing it.
   */
  initialParcel?: Parcel | null;
}

export default function App({ initialParcel = null }: AppProps = {}) {
  // Bbox is the source of truth for which permits are loaded. It updates
  // on debounced map moveend (see handleMapReady) and gets clamped server-
  // side to NYC's extent. `loadParcelByBbl` covers BBL-specific paths that
  // don't depend on viewport (cold-start /parcel/{bbl}, popstate, search).
  const [bbox, setBbox] = useState<Bbox | null>(null);
  const { parcels, mappableParcels, loading, error, loadParcelByBbl, resolveParcelByBbl } =
    useParcels(bbox);
  const {
    query,
    setQuery,
    suggestions,
    message: searchMessage,
    clearSearch,
    loading: searchLoading,
  } = useSearch();

  const [selectedParcel, setSelectedParcelState] = useState<Parcel | null>(initialParcel);
  // A /parcel/{bbl} whose permits couldn't be loaded (DOB NOW lookup failed):
  // the URL stays and a sheet offers a retry (story 17).
  const [unavailableBbl, setUnavailableBbl] = useState<string | null>(null);
  const [retryingUnavailable, setRetryingUnavailable] = useState(false);
  // A place with no building to open (story 35): it has no permits ('none'),
  // or they couldn't be loaded ('error'). One chosen in search stays out of
  // the URL. One that came from a link (`linked`) keeps the link's URL, which
  // answers 404 all the same.
  const [searched, setSearched] = useState<{
    place: { bbl: string; placeName?: string; center: [number, number] | null };
    status: 'none' | 'error';
    linked?: boolean;
  } | null>(null);
  // Opening or closing a real parcel always clears both.
  const setSelectedParcel = useCallback((p: Parcel | null) => {
    setUnavailableBbl(null);
    setSearched(null);
    setSelectedParcelState(p);
  }, []);
  /** The saved buildings list (story 22). */
  const [savedListOpen, setSavedListOpen] = useState(false);
  const [sheetSource, setSheetSource] = useState<SheetSource>(
    initialParcel ? 'share_link' : 'map',
  );
  const mapInstanceRef = useRef<MapboxMap | null>(null);
  // State (not just ref) so the auto-fly effect re-runs when the map loads
  // after a cold-start hydration that already set selectedParcel.
  const [mapInstance, setMapInstance] = useState<MapboxMap | null>(null);

  // ---- URL routing for /parcel/{bbl} share links --------------------------
  // The URL is the source of truth for which parcel is open. On mount we
  // parse it once to figure out if we landed on a deep link; everything
  // after that is driven by selectedParcel state via pushState/popstate.
  //
  // The landing URL is left untouched (query string included, so src and
  // utm_* survive) until the deep-linked parcel has resolved. Earlier this
  // pushed "/" while the parcel was loading and then "/parcel/{bbl}",
  // which dropped the query and added a stray history entry.
  const initialBblFromUrl = useMemo(
    () =>
      typeof window === 'undefined'
        ? initialParcel?.bbl ?? null
        : parseParcelBblFromPath(window.location.pathname),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialHydratedRef = useRef(false);
  /** True once the landing URL has been resolved; gates URL syncing. */
  const urlReadyRef = useRef(false);

  // First commit is done: components may read browser-only state again.
  useEffect(() => {
    setHydrating(false);
  }, []);

  /**
   * /parcel/{bbl} with no permits: says so if the lot is real. False when the
   * city has no such lot, or can't be asked: then there's nothing to show.
   */
  const openLotWithoutPermits = useCallback(async (bbl: string): Promise<boolean> => {
    const lot = await fetchLot(bbl).catch(() => null);
    // Something else was opened meanwhile.
    if (parseParcelBblFromPath(window.location.pathname) !== bbl) return true;
    if (!lot) return false;
    setSavedListOpen(false);
    setSelectedParcel(null);
    setSearched({
      place: { bbl, placeName: lot.address ? `${lot.address}, ${boroughOf(bbl)}` : undefined, center: lot.center },
      status: 'none',
      linked: true,
    });
    return true;
  }, [setSelectedParcel]);

  // Hydrate from URL on mount: only fires for cold-start /parcel/{bbl} hits
  // that did not arrive server-rendered. Fetches the parcel directly via
  // loadParcelByBbl regardless of viewport.
  useEffect(() => {
    if (initialHydratedRef.current) return;
    initialHydratedRef.current = true;

    if (!initialBblFromUrl || initialParcel) {
      urlReadyRef.current = true;
      return;
    }

    resolveParcelByBbl(initialBblFromUrl).then(async (r) => {
      urlReadyRef.current = true;
      if (r.status === 'ok') {
        setSelectedParcel(r.parcel);
        setSheetSource('share_link');
      } else if (r.status === 'error') {
        // The parcel may exist; its lookup failed. Stay on its URL.
        setUnavailableBbl(initialBblFromUrl);
      } else if (!(await openLotWithoutPermits(initialBblFromUrl))) {
        // Nothing to show: land on the map at "/" (as before), replacing the
        // dead deep link instead of stacking a history entry on top of it.
        window.history.replaceState(
          { bbl: null },
          '',
          `/${window.location.search}${window.location.hash}`,
        );
      }
    });
  }, [initialBblFromUrl, initialParcel, openLotWithoutPermits, resolveParcelByBbl, setSelectedParcel]);

  // Keep the URL in sync with selection state (after the landing URL has
  // resolved). Moving to a different path starts a clean URL.
  useEffect(() => {
    if (!urlReadyRef.current) return;
    const bbl = selectedParcel?.bbl ?? (searched?.linked ? searched.place.bbl : unavailableBbl);
    const targetPath = bbl ? `/parcel/${bbl}` : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ bbl }, '', targetPath);
    }
  }, [selectedParcel, unavailableBbl, searched]);

  // Browser back/forward: re-derive selection from the URL.
  useEffect(() => {
    const onPopState = async () => {
      const bbl = parseParcelBblFromPath(window.location.pathname);
      if (!bbl) {
        setSelectedParcel(null);
        return;
      }
      const r = await resolveParcelByBbl(bbl);
      if (r.status === 'ok') {
        setSelectedParcel(r.parcel);
        setSheetSource('share_link');
      } else if (r.status === 'error') {
        setSelectedParcel(null);
        setUnavailableBbl(bbl);
      } else if (!(await openLotWithoutPermits(bbl))) {
        setSelectedParcel(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [openLotWithoutPermits, resolveParcelByBbl, setSelectedParcel]);

  const handleRetryUnavailable = useCallback(async () => {
    if (!unavailableBbl) return;
    setRetryingUnavailable(true);
    const r = await resolveParcelByBbl(unavailableBbl);
    setRetryingUnavailable(false);
    if (r.status === 'ok') {
      setSelectedParcel(r.parcel);
      setSheetSource('share_link');
    } else if (r.status === 'none' && !(await openLotWithoutPermits(unavailableBbl))) {
      setSelectedParcel(null);
    }
  }, [unavailableBbl, openLotWithoutPermits, resolveParcelByBbl, setSelectedParcel]);

  // The place with no permits, above its short panel, once the map is ready.
  useEffect(() => {
    if (!mapInstance || !searched?.place.center) return;
    mapInstance.flyTo({
      center: searched.place.center,
      zoom: 16,
      padding:
        window.innerWidth < 768
          ? { top: 60, bottom: 180, left: 20, right: 20 }
          : { top: 60, bottom: 60, left: 420, right: 60 },
      duration: 400,
    });
  }, [mapInstance, searched?.place]);

  // For URL-driven selection (cold-start /parcel/{bbl} or back/forward),
  // fly the map to the parcel once both the parcel AND the map are ready.
  // The search and marker-click paths fly themselves with their own padding
  // — this effect only handles share_link source so we don't double-fly.
  useEffect(() => {
    if (sheetSource !== 'share_link') return;
    if (!mapInstance || !selectedParcel) return;
    if (selectedParcel.latitude === 0 && selectedParcel.longitude === 0) return;

    const isMobile = window.innerWidth < 768;
    mapInstance.flyTo({
      center: [selectedParcel.longitude, selectedParcel.latitude],
      zoom: 16,
      padding: isMobile
        ? { top: 60, bottom: Math.round(window.innerHeight * 0.67), left: 20, right: 20 }
        : { top: 60, bottom: 60, left: 420, right: 60 },
      duration: 600,
    });
  }, [mapInstance, selectedParcel, sheetSource]);

  // ---- Saved list ----------------------------------------------------------
  // Single source of truth for bookmarks; the sheet's Save control is derived
  // from it by the open parcel's id (see useSavedParcels).
  const { savedParcelIds, setSaved: handleBookmarkToggle } = useSavedParcels();

  // ---- Saved buildings list (story 22) -------------------------------------
  /** The place opened from the list, whose row gets focus back (story 33). */
  const savedReturnRef = useRef<string | null>(null);
  const orderedSavedIds = useMemo(() => orderBySavedAt(savedParcelIds), [savedParcelIds]);

  // Opening a saved building's sheet, or saving the open one, records the
  // permits as seen, which clears its "new" tag in the list.
  const selectedIsSaved = selectedParcel ? savedParcelIds.has(selectedParcel.parcelId) : false;
  useEffect(() => {
    if (selectedParcel && selectedIsSaved) markSeen(selectedParcel);
  }, [selectedParcel, selectedIsSaved]);

  const handleOpenSavedList = useCallback(() => {
    track(AnalyticsEvents.SAVED_LIST_OPENED, { count: savedParcelIds.size });
    savedReturnRef.current = null;
    setSavedListOpen(true);
  }, [savedParcelIds]);

  const handleDeleteSaved = useCallback(
    (bbl: string) => {
      handleBookmarkToggle(bbl, false);
      track(AnalyticsEvents.PARCEL_BOOKMARK_REMOVED, { parcelId: bbl, bbl, source: 'saved_list' });
    },
    [handleBookmarkToggle],
  );

  // ---- User location state --------------------------------------------------
  const [userLocation, setUserLocation] = useState<[number, number] | null>(null);

  // ---- Geolocation ---------------------------------------------------------
  const [locateState, setLocateState] = useState<LocateState>('idle');

  const handleLocate = useCallback(() => {
    if (!navigator.geolocation) return;

    setLocateState('loading');

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { longitude, latitude } = position.coords;
        setUserLocation([longitude, latitude]);
        mapInstanceRef.current?.flyTo({
          center: [longitude, latitude],
          zoom: 14,
          duration: 600,
        });
        setLocateState('idle');
      },
      () => {
        setLocateState('denied');
        setTimeout(() => setLocateState('idle'), 2500);
      },
      { timeout: 10_000 },
    );
  }, []);

  const locateBtnClass = [
    'cp-locate-btn',
    locateState === 'loading' ? 'cp-locate-btn--loading' : '',
    locateState === 'denied' ? 'cp-locate-btn--denied' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const locateLabel =
    locateState === 'loading'
      ? 'Getting your location…'
      : locateState === 'denied'
        ? 'Location unavailable'
        : 'Center on my location';

  // ---- Map ready callback --------------------------------------------------
  // Wires up viewport-aware data fetching: every moveend coalesces (after a
  // BBOX_DEBOUNCE_MS quiet period) into a single setBbox, which triggers a
  // new /api/parcels?bbox=... fetch in useParcels.
  const handleMapReady = useCallback((map: MapboxMap) => {
    mapInstanceRef.current = map;
    setMapInstance(map);

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const pushCurrentBbox = () => {
      const b = map.getBounds();
      if (!b) return;
      setBbox({
        minLng: b.getWest(),
        minLat: b.getSouth(),
        maxLng: b.getEast(),
        maxLat: b.getNorth(),
      });
    };
    const onMoveEnd = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(pushCurrentBbox, BBOX_DEBOUNCE_MS);
    };

    // Initial fetch immediately (no debounce — the user is already looking
    // at the map and we want markers on it as fast as possible).
    pushCurrentBbox();
    map.on('moveend', onMoveEnd);
  }, []);

  // ---- Marker click --------------------------------------------------------
  // ParcelDetailSheet's effect fires `parcel_detail_viewed` with the
  // appropriate entry_source on every open, so we don't fire any
  // analytics here directly.
  // Map points carry no permits (summaryOnly), so the sheet opens once the
  // full parcel has loaded; the map starts flying right away. A newer click
  // supersedes an older one still loading.
  const markerClickTokenRef = useRef(0);
  const handleMarkerClick = useCallback((parcel: Parcel) => {
    const token = ++markerClickTokenRef.current;
    const open = (full: Parcel) => {
      if (markerClickTokenRef.current !== token) return;
      setSavedListOpen(false); // closing this sheet goes back to the map (story 28)
      setSelectedParcel(full);
      setSheetSource('map');
    };
    if (parcel.summaryOnly) {
      loadParcelByBbl(parcel.bbl).then((full) => {
        if (full) open(full);
      });
    } else {
      open(parcel);
    }

    // Mobile-aware marker click flyTo
    const isMobile = window.innerWidth < 768;
    mapInstanceRef.current?.flyTo({
      center: [parcel.longitude, parcel.latitude],
      zoom: mapInstanceRef.current.getZoom() < 15 ? 15 : mapInstanceRef.current.getZoom(),
      padding: isMobile
        ? { top: 60, bottom: Math.round(window.innerHeight * 0.67), left: 20, right: 20 }
        : { top: 60, bottom: 60, left: 420, right: 60 },
      duration: 400,
    });
  }, [loadParcelByBbl]);

  // ---- Saved places on the map (story 27) ----------------------------------
  const parcelsWithSelection = useMemo(
    () => (selectedParcel ? [...parcels, selectedParcel] : parcels),
    [parcels, selectedParcel],
  );
  const savedPlaces = useSavedPlaces(savedParcelIds, parcelsWithSelection, resolveParcelByBbl);
  const handleSavedPlaceClick = useCallback(
    (bbl: string) => {
      const loaded = parcelsWithSelection.find((p) => p.bbl === bbl);
      if (loaded) {
        handleMarkerClick(loaded);
        return;
      }
      resolveParcelByBbl(bbl).then((r) => {
        if (r.status === 'ok') handleMarkerClick(r.parcel);
      });
    },
    [parcelsWithSelection, handleMarkerClick, resolveParcelByBbl],
  );

  // ---- Search result selected ----------------------------------------------
  // Every suggestion carries its lot number, so it opens that building and
  // never a neighbor (story 34). With no permits there, or if they can't be
  // loaded, the panel says which (story 35).
  const showSearched = useCallback((place: NonNullable<typeof searched>['place'], status: 'none' | 'error') => {
    setSearched({ place, status });
    if (status === 'none') track(AnalyticsEvents.SEARCH_NO_PERMITS, { bbl: place.bbl });
  }, []);

  const searchedRef = useRef(searched);
  searchedRef.current = searched;
  const handleRetrySearched = useCallback(async () => {
    if (!searched) return;
    setRetryingUnavailable(true);
    const r = await resolveParcelByBbl(searched.place.bbl);
    setRetryingUnavailable(false);
    if (searchedRef.current !== searched) return; // closed meanwhile
    if (r.status === 'ok') {
      setSelectedParcel(r.parcel);
      setSheetSource('search');
    } else {
      showSearched(searched.place, r.status);
    }
  }, [searched, resolveParcelByBbl, setSelectedParcel, showSearched]);

  const handleSearchSelect = useCallback(
    async (suggestion: SearchSuggestion) => {
      const [lng, lat] = suggestion.center;
      const r = await resolveParcelByBbl(suggestion.bbl);

      if (r.status === 'ok') {
        const matched = r.parcel;
        // Fly to the matched parcel's stored coords if available, otherwise
        // use the geocoded coordinates.
        const flyLng = matched.longitude !== 0 ? matched.longitude : lng;
        const flyLat = matched.latitude !== 0 ? matched.latitude : lat;

        mapInstanceRef.current?.flyTo({
          center: [flyLng, flyLat],
          zoom: 16,
          duration: 400,
        });

        // parcel_detail_viewed is emitted by ParcelDetailSheet's effect.
        setSavedListOpen(false); // closing this sheet goes back to the map (story 28)
        setSelectedParcel(matched);
        setSheetSource('search');
      } else {
        setSavedListOpen(false);
        setSelectedParcel(null);
        showSearched(suggestion, r.status);
      }

      clearSearch();
    },
    [clearSearch, resolveParcelByBbl, setSelectedParcel, showSearched],
  );

  // ---- Open a building from the saved list (story 22) -----------------------
  const handleOpenSavedParcel = useCallback(
    (parcel: Parcel, newCount: number) => {
      track(AnalyticsEvents.SAVED_LIST_ITEM_OPENED, {
        bbl: parcel.bbl,
        had_new: newCount > 0,
        new_count: newCount,
      });
      savedReturnRef.current = parcel.bbl;
      setSavedListOpen(false);
      setSelectedParcel(parcel);
      setSheetSource('saved_list');
      if (parcel.latitude !== 0 || parcel.longitude !== 0) {
        const isMobile = window.innerWidth < 768;
        mapInstanceRef.current?.flyTo({
          center: [parcel.longitude, parcel.latitude],
          zoom: 16,
          padding: isMobile
            ? { top: 60, bottom: Math.round(window.innerHeight * 0.67), left: 20, right: 20 }
            : { top: 60, bottom: 60, left: 420, right: 60 },
          duration: 400,
        });
      }
    },
    [setSelectedParcel],
  );

  // ---- Close sheet ---------------------------------------------------------
  // A place opened from Saved Places goes back to the list when its sheet
  // closes, as in Google Maps and Apple Maps (story 28). Opening another
  // parcel from the map or search changes sheetSource, so that one closes
  // to the map.
  const handleCloseSheet = useCallback(() => {
    if (selectedParcel && sheetSource === 'saved_list') setSavedListOpen(true);
    setSelectedParcel(null);
  }, [selectedParcel, sheetSource]);

  // Where the list was scrolled, so coming back lands in the same place.
  const savedListScrollRef = useRef(0);
  const handleCloseSavedList = useCallback(() => {
    savedListScrollRef.current = 0;
    savedReturnRef.current = null;
    setSavedListOpen(false);
  }, []);

  // Which sheet is open, if any; the credit line follows its height.
  const appRef = useRef<HTMLElement>(null);
  const sheetKey = selectedParcel
    ? `p:${selectedParcel.parcelId}`
    : searched
      ? `${searched.status}:${searched.place.bbl}`
      : unavailableBbl
        ? `u:${unavailableBbl}`
        : savedListOpen
          ? 'saved'
          : null;
  useSheetHeightVar(appRef, sheetKey);
  useSheetFocus(appRef, sheetKey, initialBblFromUrl);

  return (
    <main
      ref={appRef}
      className={`cp-app${sheetKey ? ' cp-app--sheet-open' : ''}`}
    >
      {/* With a sheet open, its title is the page's main heading. */}
      {!sheetKey && <h1 className="cp-sr-only">City Permits</h1>}

      {/* Map — always behind everything */}
      <MapView
        parcels={mappableParcels}
        selectedParcelId={selectedParcel?.parcelId ?? null}
        savedParcelIds={savedParcelIds}
        savedPlaces={savedPlaces}
        onSavedPlaceClick={handleSavedPlaceClick}
        userLocation={userLocation}
        searchedPoint={searched?.place.center ?? null}
        onMarkerClick={handleMarkerClick}
        onMapReady={handleMapReady}
      />

      {/* ---- Bottom bar -------------------------------------------------------
           Mobile:  fixed at the bottom of the screen.
                    Contains search and locate button in a row.
           Desktop: repositioned by CSS to float top-left as a search container.
                    Slides off-screen when panel is open.
      ----------------------------------------------------------------------- */}
      {/* An open sheet covers it (or slides it off screen), so Tab and screen
          readers skip it until the sheet closes (story 33). */}
      <div
        className={`cp-bottom-bar${selectedParcel || searched || savedListOpen ? ' cp-bottom-bar--panel-open' : ''}`}
        role="group"
        aria-label="Search and saved places"
        tabIndex={-1}
        {...(sheetKey ? { inert: '' } : {})}
      >
        <div className="cp-search-row">
          <SearchBar
            query={query}
            onQueryChange={setQuery}
            suggestions={suggestions}
            message={searchMessage}
            onSelect={handleSearchSelect}
            onClear={clearSearch}
            loading={searchLoading}
          />
          {/* Saved Places list (story 22), with the number saved */}
          <button
            className="cp-locate-btn cp-saved-btn"
            onClick={handleOpenSavedList}
            aria-label={
              savedParcelIds.size > 0
                ? `Saved Places, ${savedParcelIds.size}`
                : 'Saved Places'
            }
            title="Saved Places"
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              bookmark
            </span>
            {savedParcelIds.size > 0 && (
              <span className="cp-saved-count" aria-hidden="true">
                {savedParcelIds.size}
              </span>
            )}
          </button>
          <button
            className={locateBtnClass}
            onClick={handleLocate}
            aria-label={locateLabel}
            title={locateLabel}
            disabled={locateState === 'loading'}
          >
            <span
              className="material-symbols-outlined"
              aria-hidden="true"
              style={{
                fontVariationSettings:
                  locateState === 'loading'
                    ? "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 24"
                    : "'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 24",
              }}
            >
              {locateState === 'denied' ? 'location_disabled' : 'my_location'}
            </span>
          </button>
        </div>
      </div>

      {/* City Explorer product switcher — top-right, same as City Budget */}
      <div className="cx-switcher-anchor">
        <CityExplorerSwitcher product="city-permits" />
      </div>

      {/* Loading / error indicators */}
      {/* The wrappers are always there, so screen readers announce what appears in them. */}
      <div role="status">
        {loading && <div className="cp-loading">Loading permits…</div>}
        {searched && <span className="cp-sr-only">{searched.status === 'none' ? NO_PERMITS : NOT_LOADED}</span>}
        {!searched && unavailableBbl && <span className="cp-sr-only">{NOT_LOADED}</span>}
        {locateState === 'denied' && <span className="cp-sr-only">Location unavailable</span>}
      </div>
      <div role="alert">{error && <div className="cp-error">Error: {error}</div>}</div>

      {/* Parcel detail sheet — conditional */}
      {selectedParcel && (
        <ParcelDetailSheet
          parcel={selectedParcel}
          source={sheetSource}
          saved={savedParcelIds.has(selectedParcel.parcelId)}
          onClose={handleCloseSheet}
          onBookmarkToggle={handleBookmarkToggle}
        />
      )}
      {!selectedParcel && savedListOpen && (
        <SavedList
          savedIds={orderedSavedIds}
          resolveParcel={resolveParcelByBbl}
          onOpenParcel={handleOpenSavedParcel}
          onDelete={handleDeleteSaved}
          onClose={handleCloseSavedList}
          scrollRef={savedListScrollRef}
          returnToBbl={savedReturnRef.current}
        />
      )}
      {!selectedParcel && searched && (
        <ParcelUnavailableSheet
          bbl={searched.place.bbl}
          placeName={searched.place.placeName}
          noPermits={searched.status === 'none'}
          retrying={retryingUnavailable}
          onRetry={handleRetrySearched}
          onClose={handleCloseSheet}
        />
      )}
      {!selectedParcel && !searched && unavailableBbl && (
        <ParcelUnavailableSheet
          bbl={unavailableBbl}
          retrying={retryingUnavailable}
          onRetry={handleRetryUnavailable}
          onClose={handleCloseSheet}
        />
      )}

      {/* Attribution — bottom-left, beside Mapbox attribution */}
      <div className="cp-attribution">
        <span>Built by </span>
        <a
          href="https://ignacioospina.com"
          target="_blank"
          rel="noopener noreferrer"
          className="cp-attribution-link"
        >
          Ignacio Ospina
        </a>
        <a
          href="https://www.linkedin.com/in/ignacioospina/"
          target="_blank"
          rel="noopener noreferrer"
          className="cp-attribution-linkedin"
          aria-label="LinkedIn"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
          </svg>
        </a>
        <span className="cp-attribution-sep" aria-hidden="true">·</span>
        <a
          href="https://ignacioospina.com/privacy"
          target="_blank"
          rel="noopener noreferrer"
          className="cp-attribution-privacy"
        >
          Privacy
        </a>
      </div>
    </main>
  );
}
