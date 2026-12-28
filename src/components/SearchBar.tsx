// ---------------------------------------------------------------------------
// SearchBar.tsx
// Address search input with a dropdown of suggestions (hooks/useSearch.ts).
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
  /** Shown in place of the suggestions when there are none. */
  message?: string | null;
  onSelect: (suggestion: SearchSuggestion) => void;
  onClear: () => void;
  loading: boolean;
}

export default function SearchBar({
  query,
  onQueryChange,
  suggestions,
  message = null,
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
  }, [suggestions, message]);
  const open = suggestions.length > 0 && !dismissed;
  const notice = suggestions.length === 0 && !dismissed ? message : null;

  const select = (s: SearchSuggestion) => {
    track(AnalyticsEvents.SEARCH_RESULT_SELECTED, {
      placeName: s.placeName,
    });
    onSelect(s);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape' && notice) {
      e.preventDefault();
      setDismissed(true);
    }
    if (!suggestions.length) return;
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
        {open ? `${suggestions.length} ${suggestions.length === 1 ? 'result' : 'results'}` : (notice ?? '')}
      </span>

      {/* The line above is what screen readers announce. */}
      {notice && (
        <div className="cp-search-results cp-search-notice" aria-hidden="true">
          {notice}
        </div>
      )}

      {open && (
        <ul className="cp-search-results" id="cp-search-results" role="listbox" aria-label="Search results">
          {suggestions.map((s, i) => {
            // "31-48 Crescent St, Astoria, Queens": the address, then where it is.
            const [primary, ...where] = s.placeName.split(', ');
            const secondary = where.join(', ');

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
