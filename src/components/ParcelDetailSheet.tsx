// ---------------------------------------------------------------------------
// ParcelDetailSheet.tsx
// Bottom sheet overlay showing parcel details.
//
// Sections:
//   1. "What's Being Built Here" — expanded by default
//   2. "Permit History" — collapsed by default
//   3. "About this Parcel" — collapsed by default
//
// Sections expand and collapse independently.
// Header: address + close on one row; Save and Share as labelled pills.
// Share uses navigator.share with a clipboard fallback.
// Save is a local toggle per parcel. The first save shows a one-time email
// alerts prompt (fake door for Watch an Address).
// ---------------------------------------------------------------------------

import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useFitHeight } from '../hooks/useFitHeight';
import { useOlderPermits } from '../hooks/useOlderPermits';
import type { Parcel } from '../types';
import ProjectCard, { permitCount } from './ProjectCard';
import EmptyState from './EmptyState';
import PermitHistorySection from './PermitHistorySection';
import AboutParcelSection from './AboutParcelSection';
import { track, AnalyticsEvents, distinctId } from '../services/analytics';
import { isInternalDevice } from '../services/internalOptOut';
import { findVenueAliasByBbl } from '../services/venueAliases';
import { formatStreetAddress, formatBorough } from '../utils/formatters';
import { summarizeParcel, summaryParts } from '../services/parcelSummary';
import { groupPastPermits, groupPermitsByProject, mergeRenewals } from '../services/projects';
import { nycToday } from '../../lib/nycDate';
import {
  RESEARCH_FORM_URL,
  canShowResearchInvite,
  markPromptShownThisVisit,
  markResearchInviteDone,
} from '../services/promptGate';

/**
 * Where the user came from when this parcel was opened. Drives the
 * `entry_source` property on `parcel_detail_viewed` so the launch arc's
 * share-flow / search / map / direct-deep-link audiences can be told
 * apart in PostHog.
 */
/** Building Reports price page (fake door with a waitlist). */
const REPORT_BASE_URL = 'https://nyc-building-reports.vercel.app/';

/**
 * Building Reports is another site, so it can't see this device's opt-out.
 * On our own devices, add internal=1 to the link at click time (not in the
 * rendered href, which comes from the server and must match on hydration).
 */
function carryInternalOptOut(link: HTMLAnchorElement): void {
  if (!isInternalDevice()) return;
  const url = new URL(link.href);
  url.searchParams.set('internal', '1');
  link.href = url.toString();
}

export type ParcelSheetEntrySource = 'search' | 'map' | 'share_link' | 'direct' | 'saved_list';

interface ParcelDetailSheetProps {
  parcel: Parcel;
  source: ParcelSheetEntrySource;
  onClose: () => void;
  /**
   * Whether this parcel is in the saved list. Derived by the parent from the
   * list on every render; the sheet keeps no copy, so a parcel switch can't
   * show the previous parcel's state.
   */
  saved: boolean;
  onBookmarkToggle?: (parcelId: string, saved: boolean) => void;
}

/**
 * Module-level guard so `time_to_parcel_detail` fires at most once per
 * page session. Resets only on a full reload.
 */
let timeToParcelDetailFired = false;

/**
 * True if the current page session was loaded directly (cold start) rather
 * than restored from history or arrived via a back/forward navigation. Used
 * to gate `time_to_parcel_detail` so we only measure the launch-arc-relevant
 * "user landed at a City Permits URL and saw a permit" path.
 */
function isColdStartSession(): boolean {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    return !nav || nav.type === 'navigate';
  } catch {
    return true;
  }
}

export default function ParcelDetailSheet({
  parcel,
  source,
  onClose,
  saved,
  onBookmarkToggle,
}: ParcelDetailSheetProps) {
  // ---- Story 25: one-line summary ------------------------------------------
  // The server render passes its summary in the parcel; otherwise the same
  // rules run here on the permits.
  const summaryText = useMemo(
    () => (parcel.summary !== undefined ? parcel.summary : summarizeParcel(parcel)),
    [parcel],
  );
  const summaryDate = formatSummaryDate(parcel.dataAsOf ?? nycToday());
  // Story 23: permits older than the table's 2 years, from DOB, after open.
  const older = useOlderPermits(parcel);
  // Story 30: past permits inside their project; Permit History keeps the rest.
  // Story 32: older rows can be earlier periods of a permit already here.
  const permits = useMemo(
    () => mergeRenewals([...parcel.activePermits, ...parcel.permitHistory, ...older.permits]),
    [parcel, older],
  );
  const activePermits = useMemo(() => permits.filter((p) => p.isActive), [permits]);
  const pastPermits = useMemo(
    () =>
      groupPastPermits(permits.filter((p) => !p.isActive), parcel.projects, [
        ...(parcel.pastFilings ?? []),
        ...older.filings,
      ]),
    [permits, parcel, older],
  );
  useEffect(() => {
    if (summaryText) track(AnalyticsEvents.SUMMARY_SHOWN, { bbl: parcel.bbl });
    // Once per parcel opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcel.bbl]);

  // ---- Story 29: permits under their project --------------------------------
  const permitGroups = useMemo(
    () => groupPermitsByProject(activePermits, parcel.projects),
    [activePermits, parcel],
  );
  const firstProject = parcel.projects?.[0];
  /** Nothing active, but there were permits (story 31). */
  const pastOnly = parcel.activePermits.length === 0 && parcel.permitHistory.length > 0;
  // "3 projects · 9 active permits". Permits with no filing count as permits,
  // never as a project.
  const projectTotal = permitGroups.filter((g) => g.project).length;
  const totals = [
    projectTotal && `${projectTotal.toLocaleString('en-US')} ${projectTotal === 1 ? 'project' : 'projects'}`,
    parcel.activePermits.length && permitCount(parcel.activePermits.length),
  ]
    .filter(Boolean)
    .join(' · ');
  useEffect(() => {
    if (!firstProject) return;
    track(AnalyticsEvents.PROJECT_CARD_SHOWN, {
      bbl: parcel.bbl,
      job_type: firstProject.jobType,
      project_count: parcel.projects!.length,
    });
    // Once per parcel opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcel.bbl]);

  // ---- Item 4: localStorage-backed bookmark (persists across opens) --------
  const [activeOpen, setActiveOpen] = useState(true);

  // ---- Analytics ---------------------------------------------------------
  // Two events fire on every parcel-detail render:
  //   1. parcel_detail_viewed — canonical funnel event, with entry_source
  //      ∈ search | map | share_link | direct so the share-flow audience
  //      can be told apart from search/map traffic.
  //   2. time_to_parcel_detail — fires ONLY for the first parcel render of
  //      a cold-start page session, with `ms` measured from navigation
  //      start. Gates the brief's sub-5-second Aha moment claim.
  useEffect(() => {
    track(AnalyticsEvents.PARCEL_DETAIL_VIEWED, {
      parcelId: parcel.parcelId,
      bbl: parcel.bbl,
      entry_source: source,
      // Story 17: tells parcels with active permits from history-only ones.
      parcel_state: parcel.activePermits.length > 0 ? 'active' : 'expired_only',
    });

    if (!timeToParcelDetailFired && isColdStartSession()) {
      timeToParcelDetailFired = true;
      track(AnalyticsEvents.TIME_TO_PARCEL_DETAIL, {
        ms: Math.round(performance.now()),
        entry_source: source,
        parcelId: parcel.parcelId,
        bbl: parcel.bbl,
      });
    }
  }, [parcel.parcelId, parcel.bbl, source]);

  // ---- Full report CTA (fake door for Building Reports) ----------
  // The address is passed too, so Building Reports shows the same address as
  // this sheet (story 13).
  const reportUrl = `${REPORT_BASE_URL}?${new URLSearchParams({
    src: 'citypermits',
    bbl: parcel.bbl,
    address: formatStreetAddress(parcel.displayAddress),
  }).toString()}`;
  const reportCtaProps = {
    parcelId: parcel.parcelId,
    bbl: parcel.bbl,
    entry_source: source,
    active_permits: parcel.activePermits.length,
  };
  // One impression per parcel view. The ref also keeps StrictMode's
  // re-run effects from counting the same view twice.
  const reportShownForRef = useRef<string | null>(null);
  useEffect(() => {
    if (reportShownForRef.current === parcel.parcelId) return;
    reportShownForRef.current = parcel.parcelId;
    track(AnalyticsEvents.REPORT_CTA_SHOWN, reportCtaProps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parcel.parcelId]);
  const handleReportClick = (e: MouseEvent<HTMLAnchorElement>) => {
    track(AnalyticsEvents.REPORT_CTA_CLICKED, reportCtaProps);
    carryInternalOptOut(e.currentTarget);
  };

  // ---- Close ---------------------------------------------------------------
  const handleClose = () => {
    track(AnalyticsEvents.PARCEL_SHEET_CLOSED, { parcelId: parcel.parcelId });
    onClose();
  };

  // ---- Header rendering ----------------------------------------------------
  // For BBLs in the venue alias table (Brooklyn Mirage, Pacific Park,
  // Chinatown jail), surface the recognizable name as the primary header
  // and demote the rep-row address to a secondary line. For all other
  // parcels, the rep-row address stays primary and there is no secondary
  // address line.
  // Legibility sprint (May 2026): the friendly-name override path passes
  // through unchanged (curated titles like "Brooklyn Mirage / Avant Gardner
  // / Pacha New York" are already cased correctly). The H1 fallback and
  // the secondary address subtitle both get Title Case + street-suffix
  // abbreviation so a raw "112 WHITE STREET" renders as "112 White St".
  const venueAlias = findVenueAliasByBbl(parcel.bbl);
  const primaryHeader = venueAlias
    ? venueAlias.name
    : formatStreetAddress(parcel.displayAddress);
  const secondaryAddress = venueAlias
    ? formatStreetAddress(parcel.displayAddress)
    : null;

  // ---- Neighbourhood + borough context line --------------------------------
  // The borough field arrives in ALL CAPS from the NYC API ("BROOKLYN"); the
  // NTA field is already mixed case ("East Williamsburg"). Title-case both
  // for safety (idempotent on already-clean input) so the line reads as
  // "East Williamsburg, Brooklyn".
  const contextParts = [parcel.nta, parcel.borough]
    .filter(Boolean)
    .map((s) => formatBorough(s));
  const contextLine = contextParts.join(', ');

  // ---- Share action --------------------------------------------------------
  // Constructs a shareable URL pointing at this parcel's deep link
  // (`${origin}/parcel/{bbl}`), uses the Web Share API when available
  // (mobile), and falls back to clipboard. Either way we fire
  // `share_link_copied` so we can measure share-flow engagement.
  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/parcel/${parcel.bbl}`;
    const shareTitle = `City Permits — ${parcel.displayAddress}`;
    const shareText = contextLine
      ? `${parcel.displayAddress} — ${contextLine}`
      : parcel.displayAddress;

    const hasNativeShare = typeof navigator.share === 'function';
    // Every tap, recorded before the share sheet opens so a cancelled share
    // still counts (story 11).
    track(AnalyticsEvents.SHARE_CLICKED, {
      parcelId: parcel.parcelId,
      bbl: parcel.bbl,
      entry_source: source,
      method: hasNativeShare ? 'native' : 'clipboard',
    });

    let outcome: 'native_share' | 'clipboard' | 'failed' = 'failed';
    if (hasNativeShare) {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        outcome = 'native_share';
      } catch {
        // User cancelled the native share sheet — treat as no-op, do not
        // fire the share_link_copied event in that case.
        return;
      }
    } else {
      try {
        await navigator.clipboard.writeText(shareUrl);
        outcome = 'clipboard';
      } catch {
        // Clipboard unavailable (insecure context, storage blocked, etc.)
      }
    }

    track(AnalyticsEvents.SHARE_LINK_COPIED, {
      parcelId: parcel.parcelId,
      bbl: parcel.bbl,
      outcome,
    });
  };

  // ---- Email alerts prompt (fake door for Watch an Address) ---------------
  // Shown once per parcel, right after it is saved. "Yes" opens the Building
  // Reports price page with the address prefilled; "No thanks" dismisses it
  // for this parcel. Either answer is remembered on this device.
  const alertsPromptKey = `cp_alerts_prompt_done_${parcel.parcelId}`;
  const [showAlertsPrompt, setShowAlertsPrompt] = useState(false);

  const alertsPromptDone = () => {
    try {
      return localStorage.getItem(alertsPromptKey) === 'true';
    } catch {
      return false;
    }
  };
  const markAlertsPromptDone = () => {
    try {
      localStorage.setItem(alertsPromptKey, 'true');
    } catch {
      // Storage unavailable: the prompt may show again, which is harmless.
    }
  };

  const watchUrl = `https://nyc-building-reports.vercel.app/?${new URLSearchParams({
    address: formatStreetAddress(parcel.displayAddress),
    src: 'citypermits',
    offer: 'watch',
  }).toString()}#pricing`;

  const handleAlertsYes = (e: MouseEvent<HTMLAnchorElement>) => {
    track(AnalyticsEvents.WATCH_PROMPT_YES, { parcelId: parcel.parcelId, bbl: parcel.bbl });
    carryInternalOptOut(e.currentTarget);
    markAlertsPromptDone();
    setShowAlertsPrompt(false);
  };
  const handleAlertsNo = () => {
    track(AnalyticsEvents.WATCH_PROMPT_DISMISSED, { parcelId: parcel.parcelId, bbl: parcel.bbl });
    markAlertsPromptDone();
    setShowAlertsPrompt(false);
  };

  // ---- Research invite (after the first project or permit opened) ---------
  // One ask per visit: the alerts prompt wins, and this invite never shows in
  // the same visit as it. Rendered under what was opened: a permit's index in
  // the parcel, or a project's job number.
  const [inviteAfter, setInviteAfter] = useState<number | string | null>(null);
  useEffect(() => setInviteAfter(null), [parcel.parcelId]);

  // Hidden fields for the research form's webhook (story 12): the parcel,
  // this visitor's PostHog id, and whether this is one of our own devices.
  const researchParams = new URLSearchParams({
    src: 'citypermits',
    address: formatStreetAddress(parcel.displayAddress),
  });
  if (parcel.bbl) researchParams.set('bbl', parcel.bbl);
  const phId = distinctId();
  if (phId) researchParams.set('ph_id', phId);
  if (isInternalDevice()) researchParams.set('internal', '1');
  const researchUrl = `${RESEARCH_FORM_URL}?${researchParams.toString()}`;

  const inviteUnder = (opened: number | string) => {
    if (inviteAfter !== null || showAlertsPrompt) return;
    if (!canShowResearchInvite()) return;
    markPromptShownThisVisit();
    setInviteAfter(opened);
    track(AnalyticsEvents.RESEARCH_INVITE_SHOWN, { parcelId: parcel.parcelId, bbl: parcel.bbl });
  };
  const handleInviteYes = () => {
    track(AnalyticsEvents.RESEARCH_INVITE_CLICKED, { parcelId: parcel.parcelId, bbl: parcel.bbl });
    markResearchInviteDone();
    setInviteAfter(null);
  };
  const handleInviteNo = () => {
    track(AnalyticsEvents.RESEARCH_INVITE_DISMISSED, { parcelId: parcel.parcelId, bbl: parcel.bbl });
    markResearchInviteDone();
    setInviteAfter(null);
  };

  // ---- Item 4: Bookmark toggle ---------------------------------------------
  // Side effects run once per click, outside any state updater (StrictMode
  // replays updaters, which double-fired the analytics event in dev).
  const handleBookmark = () => {
    const willSave = !saved;
    if (willSave && !alertsPromptDone()) {
      setShowAlertsPrompt(true);
      setInviteAfter(null);
      markPromptShownThisVisit();
      track(AnalyticsEvents.WATCH_PROMPT_SHOWN, { parcelId: parcel.parcelId, bbl: parcel.bbl });
    }
    if (!willSave) setShowAlertsPrompt(false);
    track(
      willSave ? AnalyticsEvents.PARCEL_BOOKMARKED : AnalyticsEvents.PARCEL_BOOKMARK_REMOVED,
      { parcelId: parcel.parcelId, bbl: parcel.bbl },
    );
    onBookmarkToggle?.(parcel.parcelId, willSave);
  };

  // ---- Scroll: frosted title bar once content is beneath it (story 15) ----
  const sheetRef = useRef<HTMLDivElement>(null);
  useFitHeight(sheetRef); // desktop panel fits its content (story 24)
  const [scrolled, setScrolled] = useState(false);
  const handleSheetScroll = () => {
    const top = sheetRef.current?.scrollTop ?? 0;
    setScrolled(top > 0);
  };
  // A new parcel starts at the top.
  useEffect(() => {
    if (sheetRef.current) sheetRef.current.scrollTop = 0;
    setScrolled(false);
  }, [parcel.parcelId]);

  const researchInvite = (
      <div
        className="cp-alerts-prompt cp-research-invite"
        role="region"
        aria-label="Research invite"
      >
        <div className="cp-alerts-prompt-body">
          <span
            className="material-symbols-outlined cp-alerts-prompt-icon"
            aria-hidden="true"
          >
            feedback
          </span>
          <div>
            <p className="cp-alerts-prompt-title">
              Use this for work or your neighborhood?
            </p>
            <p className="cp-alerts-prompt-text">
              Tell me how in 15 minutes. I'm building this solo, and
              your answer shapes what comes next.
            </p>
          </div>
        </div>
        <div className="cp-alerts-prompt-actions">
          <button className="cp-text-btn" onClick={handleInviteNo}>
            No thanks
          </button>
          <a
            className="cp-filled-btn"
            href={researchUrl}
            target="_blank"
            rel="noopener"
            onClick={handleInviteYes}
          >
            Tell me
          </a>
        </div>
      </div>
  );
  const inviteIfAfter = (opened: number | string) => (inviteAfter === opened ? researchInvite : null);

  return (
    <div className="cp-sheet-overlay">
      {/* The sheet itself scrolls (story 15). The title bar sticks to the
          top; the address context, actions and everything below scroll under
          it, and the bar turns to frosted glass once anything is beneath. */}
      <div className="cp-sheet" ref={sheetRef} role="region" aria-labelledby="cp-sheet-title" onScroll={handleSheetScroll}>
        {/* ---- Title bar: address and close, always visible ---- */}
        <div className={`cp-sheet-bar${scrolled ? ' cp-sheet-bar--scrolled' : ''}`}>
          <div className="cp-sheet-title-row">
            <div className="cp-sheet-title-text">
              <h1 className="cp-sheet-address" id="cp-sheet-title" tabIndex={-1}>{primaryHeader}</h1>
            </div>
            <button
              className="cp-icon-btn cp-icon-btn--filled"
              data-cp-close=""
              aria-label="Close"
              title="Close"
              onClick={handleClose}
            >
              <span className="material-symbols-outlined" aria-hidden="true">close</span>
            </button>
          </div>
        </div>

        {/* ---- Header: second address line, actions, alerts prompt ---- */}
        <div className="cp-sheet-header">
          {secondaryAddress && (
            <p className="cp-sheet-context">{secondaryAddress}</p>
          )}
          {contextLine && (
            <p className="cp-sheet-context">{contextLine}</p>
          )}

          {/* Actions: Save, Share and Full report, equal-width
              tiles with the icon above the label (iOS Maps pattern, story 15;
              see .cp-action-pills) */}
          <div className="cp-action-pills">
            <button
              className={`cp-pill${saved ? ' cp-pill--active' : ''}`}
              aria-pressed={saved}
              data-cp-bookmark=""
              onClick={handleBookmark}
            >
              <span
                className="material-symbols-outlined"
                aria-hidden="true"
                style={{
                  fontVariationSettings: saved
                    ? "'FILL' 1, 'wght' 400, 'GRAD' 0, 'opsz' 20"
                    : "'FILL' 0, 'wght' 400, 'GRAD' 0, 'opsz' 20",
                }}
              >
                {saved ? 'bookmark_check' : 'bookmark'}
              </span>
              {saved ? 'Saved' : 'Save'}
            </button>
            <button className="cp-pill" onClick={handleShare}>
              <span className="material-symbols-outlined" aria-hidden="true">
                share
              </span>
              Share
            </button>
            {/* Full report: fake door for Building Reports. Same
                secondary icon button as Save and Share. */}
            <a
              className="cp-pill"
              href={reportUrl}
              target="_blank"
              rel="noopener"
              onClick={handleReportClick}
            >
              <span className="material-symbols-outlined" aria-hidden="true">
                description
              </span>
              Full report
            </a>
          </div>

          {/* One-time prompt right after saving: email alerts (fake door) */}
          {showAlertsPrompt && (
            <div className="cp-alerts-prompt" role="region" aria-label="Email alerts">
              <div className="cp-alerts-prompt-body">
                <span className="material-symbols-outlined cp-alerts-prompt-icon" aria-hidden="true">
                  mail
                </span>
                <div>
                  <p className="cp-alerts-prompt-title">
                    Email me when something changes here?
                  </p>
                  <p className="cp-alerts-prompt-text">
                    New violations, permits, or work next door. Email alerts are
                    coming soon as part of Watch an Address.
                  </p>
                </div>
              </div>
              <div className="cp-alerts-prompt-actions">
                <button className="cp-text-btn" onClick={handleAlertsNo}>
                  No thanks
                </button>
                <a
                  className="cp-filled-btn"
                  href={watchUrl}
                  target="_blank"
                  rel="noopener"
                  onClick={handleAlertsYes}
                >
                  Yes
                </a>
              </div>
            </div>
          )}
        </div>

        {/* ---- Scrollable content ---- */}
        <div className="cp-sheet-content">
          {/* Story 25: one-line summary, above the permits (Google Maps'
              review-summary pattern: soft gradient, text, source line). */}
          {summaryText && (
            <div className="cp-summary-card">
              <p className="cp-summary-text">
                {summaryParts(summaryText).map((part, i) =>
                  part.em ? (
                    <span key={i} className="cp-summary-em">
                      {part.text}
                    </span>
                  ) : (
                    <Fragment key={i}>{part.text}</Fragment>
                  ),
                )}
              </p>
              <p className="cp-summary-source">
                Summarized from DOB permits · Updated {summaryDate}
              </p>
            </div>
          )}

          {/* Section 1: What's Being Built Here (open by default, collapsible).
              With only past permits it isn't shown: Permit History comes right
              after the summary, open (story 31). */}
          {!pastOnly && (
            <div className="cp-section">
              <h2>
                <button
                  className="cp-section-header"
                  onClick={() => setActiveOpen((o) => !o)}
                  aria-expanded={activeOpen}
                >
                  <span className="cp-section-title">
                    What's Being Built Here
                    {totals && <span className="cp-section-totals">{totals}</span>}
                  </span>
                  <span
                    className="material-symbols-outlined cp-chevron"
                    aria-hidden="true"
                    style={{ transform: activeOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}
                  >
                    expand_more
                  </span>
                </button>
              </h2>

              {activeOpen && (
                <div className="cp-section-body cp-section-animate">
                  {parcel.activePermits.length > 0 ? (
                    permitGroups.map((group) => (
                      <ProjectCard
                        key={`${parcel.bbl}-${group.project?.jobNumber ?? 'other'}`}
                        bbl={parcel.bbl}
                        group={group}
                        past={group.project ? pastPermits.byProject.get(group.project.jobNumber) : undefined}
                        hasProjects={Boolean(firstProject)}
                        onProjectExpand={inviteUnder}
                        afterProject={inviteIfAfter}
                        onPermitExpand={inviteUnder}
                        afterPermit={inviteIfAfter}
                      />
                    ))
                  ) : (
                    <EmptyState parcelId={parcel.parcelId} />
                  )}
                </div>
              )}
            </div>
          )}

          {/* Section 2: Permit History, only when some project has nothing
              active (story 30): from the table's last 2 years (story 23),
              then older permits read from DOB after the sheet opens, or a
              parcel's whole history from DOB when nothing is in the window
              (story 17). */}
          {pastPermits.finished.length > 0 && (
            <PermitHistorySection
              key={parcel.parcelId}
              groups={pastPermits.finished}
              parcelId={parcel.parcelId}
              pastOnly={pastOnly}
              onProjectExpand={inviteUnder}
              afterProject={inviteIfAfter}
            />
          )}

          {/* Section 3: About this Parcel (collapsed by default) */}
          <AboutParcelSection parcel={parcel} />
        </div>
      </div>
    </div>
  );
}

const SUMMARY_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-17" -> "Dec 17, 2026", without time zone shifts. */
function formatSummaryDate(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return y && m && d ? `${SUMMARY_MONTHS[m - 1]} ${d}, ${y}` : day;
}
