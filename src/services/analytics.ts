// ---------------------------------------------------------------------------
// analytics.ts
// Thin PostHog wrapper.  All analytics calls are fire-and-forget so they
// never block UI rendering.
//
// If VITE_POSTHOG_KEY is not set, all calls are silently no-ops.
// ---------------------------------------------------------------------------

import posthog from 'posthog-js';
import { isInternalDevice } from './internalOptOut';

let initialised = false;

/**
 * Initialise PostHog.  Safe to call multiple times — subsequent calls are
 * ignored.
 */
export function initAnalytics(): void {
  const key = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
  const host = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) ||
    'https://app.posthog.com';

  if (!key) {
    console.info('[analytics] PostHog key not set — analytics disabled.');
    return;
  }

  if (initialised) return;

  // Ignacio's own devices (?internal=1) never load PostHog, so nothing is sent.
  if (isInternalDevice()) {
    console.info('[analytics] Internal device — analytics disabled.');
    return;
  }

  posthog.init(key, {
    api_host: host,
    loaded: () => {
      initialised = true;
    },
  });

  initialised = true;
}

/**
 * Track an event.  Non-blocking.
 */
export function track(
  eventName: string,
  properties?: Record<string, unknown>,
): void {
  if (!initialised) return;

  try {
    posthog.capture(eventName, properties);
  } catch {
    // Swallow — analytics must never crash the app.
  }
}

/**
 * This visitor's PostHog id, or null when analytics is off. Passed to the
 * research form so its submission joins the visit (story 12).
 */
export function distinctId(): string | null {
  if (!initialised) return null;
  try {
    return posthog.get_distinct_id() || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Event name constants
// ---------------------------------------------------------------------------
export const AnalyticsEvents = {
  MAP_VIEW_LOADED: 'map_view_loaded',
  SEARCH_STARTED: 'search_started',
  SEARCH_RESULT_SELECTED: 'search_result_selected',
  /**
   * Story 35: the address chosen has no permits, and the panel said so.
   * { bbl } only. Not a parcel_detail_viewed.
   */
  SEARCH_NO_PERMITS: 'search_no_permits',
  /**
   * Fired exactly once per parcel-detail-sheet open. Properties:
   *   - parcelId, bbl
   *   - entry_source ∈ 'search' | 'map' | 'share_link' | 'direct' so the
   *     share-flow audience can be told apart from organic engagement.
   * Canonical replacement for the older parcel_sheet_opened_from_* pair.
   */
  PARCEL_DETAIL_VIEWED: 'parcel_detail_viewed',
  /**
   * Activation: a visitor's tap put a permit's details on screen.
   * { trackingNumber, bbl, permit_state ∈ 'active' | 'past',
   *   opened_from ∈ 'card' | 'heading' (the only permit under its heading) }
   */
  PERMIT_DETAILS_EXPANDED: 'permit_details_expanded',
  PERMIT_HISTORY_EXPANDED: 'permit_history_expanded',
  /**
   * A project's active permits opened from their heading. With one permit,
   * permit_details_expanded fires too. Replaces project_card_expanded
   * (December 23 and 24, 2026).
   * { bbl, job_type (DOB's; null for permits with no filing), active_count }
   */
  ACTIVE_PERMITS_EXPANDED: 'active_permits_expanded',
  /**
   * Story 30: the same for its past permits, also when the project is
   * finished and in Permit History.
   * { bbl, job_type (DOB's; null for permits with no filing), past_count }
   */
  PAST_PERMITS_EXPANDED: 'past_permits_expanded',
  ABOUT_PARCEL_EXPANDED: 'about_parcel_expanded',
  EMPTY_STATE_VIEWED: 'empty_state_viewed',
  PARCEL_SHEET_CLOSED: 'parcel_sheet_closed',
  PARCEL_BOOKMARKED: 'parcel_bookmarked',
  PARCEL_BOOKMARK_REMOVED: 'parcel_bookmark_removed',

  /**
   * Fired after the share button completes either a Web Share API call
   * (mobile) or a clipboard write (desktop). Properties: parcelId, bbl,
   * outcome ∈ 'native_share' | 'clipboard' | 'failed'.
   */
  SHARE_LINK_COPIED: 'share_link_copied',
  /**
   * Fired on every tap of the Share button, before the share sheet or
   * clipboard write, so cancelled shares still count (story 11).
   * Properties: parcelId, bbl, entry_source, method ∈ 'native' | 'clipboard'.
   * Compare with share_link_copied to see intent versus completed shares.
   */
  SHARE_CLICKED: 'share_clicked',
  /**
   * Fired exactly once per cold-start session, the first time a parcel
   * detail renders. Properties: ms (since navigation start), entry_source,
   * parcelId, bbl. Gates the brief's sub-5-second Aha moment claim.
   */
  TIME_TO_PARCEL_DETAIL: 'time_to_parcel_detail',

  /**
   * Email alerts prompt shown once per parcel right after it is saved.
   * Fake door for Watch an Address: "Yes" opens the Building Reports price
   * page (nyc-building-reports.vercel.app) with ?address=…&src=citypermits.
   * Properties: parcelId, bbl.
   */
  /**
   * Saved buildings list (story 22). saved_list_opened: { count }.
   * saved_list_item_opened: { bbl, had_new, new_count }.
   */
  SAVED_LIST_OPENED: 'saved_list_opened',
  /** Story 25: a sheet with a one-line summary opened. { bbl } */
  SUMMARY_SHOWN: 'summary_shown',
  /**
   * Story 29: a sheet with a project card opened, once per parcel opened.
   * { bbl, job_type (DOB's, of the first card), project_count }
   */
  PROJECT_CARD_SHOWN: 'project_card_shown',
  SAVED_LIST_ITEM_OPENED: 'saved_list_item_opened',
  WATCH_PROMPT_SHOWN: 'watch_prompt_shown',
  WATCH_PROMPT_YES: 'watch_prompt_yes',
  WATCH_PROMPT_DISMISSED: 'watch_prompt_dismissed',

  /**
   * "Full report" call to action on the parcel sheet, a fake door
   * for Building Reports (nyc-building-reports.vercel.app, opened with
   * ?src=citypermits&bbl=…). Shown fires once per parcel view; clicked once
   * per click. Properties: parcelId, bbl, entry_source (same values as
   * parcel_detail_viewed: 'map' | 'search' | 'share_link', the last being a
   * direct /parcel/{bbl} link), active_permits (count on the parcel).
   */
  REPORT_CTA_SHOWN: 'report_cta_shown',
  REPORT_CTA_CLICKED: 'report_cta_clicked',

  /**
   * Research invite shown under a permit card after its first "Expand
   * Details", at most one ask per visit (the alerts prompt wins). "Tell me"
   * opens the Tally form 2jBP1j with ?src=citypermits&address=…
   * Properties: parcelId, bbl.
   */
  RESEARCH_INVITE_SHOWN: 'research_invite_shown',
  RESEARCH_INVITE_CLICKED: 'research_invite_clicked',
  RESEARCH_INVITE_DISMISSED: 'research_invite_dismissed',

  /**
   * City Explorer product switcher (same event names as City Budget).
   * CITY_EXPLORER_PRODUCT_SELECTED properties: product.
   */
  CITY_EXPLORER_OPENED: 'city_explorer_opened',
  CITY_EXPLORER_PRODUCT_SELECTED: 'city_explorer_product_selected',
} as const;
