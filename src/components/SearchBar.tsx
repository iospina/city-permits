// ---------------------------------------------------------------------------
// SearchBar.tsx
// Address search input with Mapbox Geocoding suggestions dropdown.
//
// panelOpen: when true on desktop, the container slides off-screen left
// so it doesn't overlap the parcel panel. On mobile the class has no effect
// (handled via media query in CSS).
//
// A combobox (story 33): focus stays in the field, the arrows move through
// the results, Enter opens the highlighted one and Escape closes them.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SearchSuggestion } from '../types';
import { track, AnalyticsEvents } from '../services/analytics';

interface SearchBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  suggestions: SearchSuggestion[];
  onSelect: (suggestion: SearchSuggestion) => void;
  onClear: () => void;
  loading: boolean;
}

export default function SearchBar({
  query,
  onQueryChange,
  suggestions,
  onSelect,
  onClear,
  loading,
}: SearchBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hasTrackedStart = useRef(false);

  const [active, setActive] = useState(-1);
  /** Closed with Escape; typing or an arrow shows them again. */
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    setActive(-1);
    setDismissed(false);
  }, [suggestions]);
  const open = suggestions.length > 0 && !dismissed;

  const select = (s: SearchSuggestion) => {
    track(AnalyticsEvents.SEARCH_RESULT_SELECTED, {
      placeName: s.placeName,
    });
    onSelect(s);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!suggestions.length || e.nativeEvent.isComposing) return;
    const last = suggestions.length - 1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); // keep the caret where it is
      setDismissed(false);
      if (e.key === 'ArrowDown') setActive((i) => (i >= last ? 0 : i + 1));
      else setActive((i) => (i <= 0 ? last : i - 1));
    } else if (e.key === 'Enter' && open && active >= 0) {
      e.preventDefault();
      select(suggestions[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setDismissed(true);
      setActive(-1);
    }
  };

  // Track search_started once per search session
  useEffect(() => {
    if (query.length > 0 && !hasTrackedStart.current) {
      track(AnalyticsEvents.SEARCH_STARTED);
      hasTrackedStart.current = true;
    }
    if (query.length === 0) {
      hasTrackedStart.current = false;
    }
  }, [query]);

  const handleClear = () => {
    onClear();
    inputRef.current?.focus();
  };

  return (
    <div className="cp-search-container" role="search">
      <div className="cp-search-bar">
        <span className="material-symbols-outlined cp-search-icon" aria-hidden="true">
          search
        </span>
        <input
          ref={inputRef}
          className="cp-search-input"
          type="text"
          placeholder="Search an address in NYC"
          aria-label="Search an address in NYC"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? 'cp-search-results' : undefined}
          aria-activedescendant={open && active >= 0 ? `cp-search-result-${active}` : undefined}
          autoComplete="off"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {query && (
          <button
            className="cp-search-clear"
            onClick={handleClear}
            aria-label="Clear search"
          >
            <span className="material-symbols-outlined" aria-hidden="true">close</span>
          </button>
        )}
        {loading && <span className="cp-search-spinner" />}
      </div>

      <span className="cp-sr-only" role="status">
        {open ? `${suggestions.length} ${suggestions.length === 1 ? 'result' : 'results'}` : ''}
      </span>

      {open && (
        <ul className="cp-search-results" id="cp-search-results" role="listbox" aria-label="Search results">
          {suggestions.map((s, i) => {
            // Primary: full first comma-segment of place_name. Mapbox's
            // `text` field strips the house number ("Columbia Street"
            // when the user typed "75 Columbia"); the first segment of
            // place_name preserves it ("75 Columbia Street").
            const primary = s.placeName.split(',')[0].trim() || s.text;
            const secondary = s.placeName
              .replace(/^[^,]+,\s*/, '') // remove leading "75 Columbia Street, "
              .replace(/,?\s*United States$/, '') // strip trailing country
              .trim();

            return (
              <li
                key={s.id}
                id={`cp-search-result-${i}`}
                className="cp-search-result-item"
                role="option"
                aria-selected={i === active}
                onClick={() => select(s)}
              >
                <div className="cp-result-text">
                  <span className="cp-result-primary">{primary}</span>{' '}
                  {secondary && (
                    <span className="cp-result-secondary">{secondary}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
