// ---------------------------------------------------------------------------
// CityExplorerSwitcher.tsx
// Shared City Explorer platform shell, ported from City Budget
// (src/components/CityExplorerSwitcher.tsx). Same icon, menu, items and
// behavior; Tailwind classes translated to plain CSS (.cx-switcher-* in
// styles/index.css) because City Permits does not use Tailwind.
//
// Behavior (locked, mirrors City Budget):
//  - Trigger: apps (grid) icon, top-right, every screen.
//  - Active product: 100% opacity, bold label. Inactive: 61.8% opacity, regular.
//  - Desktop: hover on inactive animates to 100% opacity, ease-in-out ~150ms.
//  - Touch target is the full circle regardless of opacity.
//  - Card: City Explorer title, two product circles, "Built by Ignacio Ospina"
//    with portfolio link + LinkedIn icon.
//  - Mobile: background dims when the card is open.
//  - Close: explicit X, tap-outside, Escape.
// ---------------------------------------------------------------------------

import { useEffect, useRef, useState } from 'react';
import { track, AnalyticsEvents } from '../services/analytics';

export type ExplorerProduct = 'city-budget' | 'city-permits';

interface ProductDef {
  id: ExplorerProduct;
  title: string;
  icon: string;
  color: string;
  href: string;
}

const PRODUCTS: ProductDef[] = [
  // City Permits: square_foot on systemOrange. City Budget: account_balance on systemBlue.
  { id: 'city-permits', title: 'City Permits', icon: 'square_foot', color: '#FF9500', href: 'https://citypermits.vercel.app' },
  { id: 'city-budget', title: 'City Budget', icon: 'account_balance', color: '#007AFF', href: 'https://citybudget.vercel.app' },
];

const PORTFOLIO_URL = 'https://ignacioospina.com';
const LINKEDIN_URL = 'https://www.linkedin.com/in/ignacioospina/';

/** Material Symbols Rounded glyph (weight 400, fill on, opsz 20), as in City Budget. */
function Icon({ name, size = 20, color }: { name: string; size?: number; color?: string }) {
  return (
    <span className="material-symbols-rounded" style={{ fontSize: size, color }} aria-hidden>
      {name}
    </span>
  );
}

interface CityExplorerSwitcherProps {
  /** Which product is currently active. Drives the active/inactive styling. */
  product: ExplorerProduct;
}

export default function CityExplorerSwitcher({ product }: CityExplorerSwitcherProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  /** Escape and the X give focus back to the button that opened it (story 33). */
  function closeAndReturn() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function toggleOpen() {
    setOpen((o) => {
      if (!o) track(AnalyticsEvents.CITY_EXPLORER_OPENED);
      return !o;
    });
  }

  // Close on tap/click outside and on Escape.
  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') closeAndReturn();
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="cx-switcher">
      {/* Trigger: apps (grid) icon */}
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Open City Explorer"
        className="cx-switcher-trigger"
      >
        <Icon name="apps" size={24} />
      </button>

      {/* Mobile dim backdrop when open (desktop shows no dim, just the popover). */}
      {open && (
        <div className="cx-switcher-backdrop" aria-hidden onClick={() => setOpen(false)} />
      )}

      {open && (
        <div role="dialog" aria-label="City Explorer" className="cx-switcher-card">
          <div className="cx-switcher-header">
            <h2 className="cx-switcher-title">City Explorer</h2>
            <button
              type="button"
              onClick={closeAndReturn}
              aria-label="Close City Explorer"
              className="cx-switcher-close"
            >
              <Icon name="close" size={20} />
            </button>
          </div>

          <div className="cx-switcher-products">
            {PRODUCTS.map((p) => {
              const active = p.id === product;
              return (
                <a
                  key={p.id}
                  href={p.href}
                  onClick={() =>
                    track(AnalyticsEvents.CITY_EXPLORER_PRODUCT_SELECTED, { product: p.id })
                  }
                  aria-current={active ? 'page' : undefined}
                  className="cx-switcher-product"
                >
                  {/* Full-size circle is always the tap target; opacity affects only paint. */}
                  <span
                    className="cx-switcher-circle"
                    style={{ backgroundColor: p.color, opacity: active ? 1 : 0.618 }}
                  >
                    <Icon name={p.icon} size={28} color="#fff" />
                  </span>
                  <span
                    className="cx-switcher-label"
                    style={{ fontWeight: active ? 700 : 400, opacity: active ? 1 : 0.618 }}
                  >
                    {p.title}
                  </span>
                </a>
              );
            })}
          </div>

          <div className="cx-switcher-footer">
            <span>Built by</span>
            <a href={PORTFOLIO_URL} className="cx-switcher-footer-link" target="_blank" rel="noreferrer">
              Ignacio Ospina
            </a>
            <a
              href={LINKEDIN_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="LinkedIn"
              className="cx-switcher-footer-linkedin"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden>
                <path d="M4.98 3.5A2.5 2.5 0 1 1 0 3.5a2.5 2.5 0 0 1 4.98 0ZM0 8.5h5V24H0V8.5Zm7.5 0h4.8v2.1h.07c.67-1.2 2.3-2.46 4.73-2.46 5.06 0 6 3.33 6 7.66V24h-5v-6.84c0-1.63-.03-3.72-2.27-3.72-2.27 0-2.62 1.77-2.62 3.6V24h-5V8.5Z" />
              </svg>
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
