// ---------------------------------------------------------------------------
// PermitCard.tsx
// Displays a single permit, on its own (Permit History) or inside a project
// card (NestedPermitCard, story 29). A chevron at the right of the title row opens
// the extra metadata, on active and historical cards alike (story 20).
// Active cards carry no status tag (their section already says they are
// active); historical cards show Expired, or the DOB status, after the title.
// ---------------------------------------------------------------------------

import { useState } from 'react';
import type { Permit } from '../types';
import { track, AnalyticsEvents } from '../services/analytics';
import {
  cleanJobDescription,
  resolveWorkPermitSuffix,
  formatSuffixTooltip,
} from '../utils/formatters';
import { pastDates, sameDescription } from '../services/projects';

interface PermitCardProps {
  permit: Permit;
  /** When true, the card can expand to show detailed metadata. */
  expandable?: boolean;
  /** Called each time the details are expanded. */
  onExpand?: () => void;
}

/**
 * Inline info-icon tooltip used to explain the trailing 2-3 letter suffix
 * on a DOB work_permit code (e.g. the "-PMM" in "B01345542-I1-PMM").
 *
 * Behaviour:
 *   - Hover (desktop) reveals the tooltip.
 *   - Tap (mobile) toggles it; tapping again or outside dismisses.
 *   - Keyboard focus (Tab) reveals it; blur hides.
 *
 * Rendered as a positioned <span> sibling to the trigger so it can float
 * above the surrounding row layout without disturbing the flex flow.
 */
function SuffixTooltip({ suffix, label }: { suffix: string; label: string }) {
  const [open, setOpen] = useState(false);
  const text = formatSuffixTooltip({ suffix, label });

  return (
    <span className="cp-suffix-tooltip">
      <button
        type="button"
        className="cp-suffix-tooltip-trigger"
        aria-label={text}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        <span className="material-symbols-outlined" aria-hidden="true">
          info
        </span>
      </button>
      {open && (
        <span className="cp-suffix-tooltip-content" role="tooltip">
          {text}
        </span>
      )}
    </span>
  );
}

/**
 * History status (stories 14, 20, 21). Shown once, in the Work Status row, in
 * DOB's own words. DOB has two statuses:
 *   Permit Issued past its expiry: "Permit Issued" in plain text, as for
 *     active permits; the date is in bold red and its label reads "Expired"
 *     instead of "Expires" (December 24). DOB never recorded the work as closed out, so
 *     it's worth asking about.
 *   Signed-off: green tag with a check, closed out properly.
 * Anything else DOB may add later shows as-is in neutral. Filled icons for
 * legibility at tag size; hidden from screen readers (the text says it).
 */
function StatusTag({ status }: { status: string }) {
  const signedOff = status === 'Signed-off';
  const variant = signedOff ? 'signed-off' : 'other';
  const icon = signedOff ? 'check_circle' : null;
  return (
    <span className={`cp-permit-badge cp-permit-badge--${variant}`}>
      {icon && (
        <span className="material-symbols-outlined cp-permit-badge-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {status}
    </span>
  );
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatCurrency(amount: number): string {
  if (!amount) return '—';
  return `$${Math.round(amount).toLocaleString('en-US')}`;
}

/** What an active or past card shows before "details". */
function SummaryFields({
  permit,
  projectDescription,
  signedOff = '',
}: {
  permit: Permit;
  projectDescription?: string;
  /** Day it was signed off, when known. */
  signedOff?: string;
}) {
  const expiredUnsigned = isExpiredUnsigned(permit);
  return (
    <>
      <div className="cp-permit-field">
        <span className="cp-permit-label">Work Status</span>
        <span className="cp-permit-value">
          {/* Expired permits read "Permit Issued" as plain text, like
              active ones; the date's label says Expired. Other
              past statuses (Signed-off) keep their tag here. */}
          {!permit.isActive && permit.permitStatus && !expiredUnsigned ? (
            <StatusTag status={permit.permitStatus} />
          ) : (
            permit.permitStatus || '—'
          )}
        </span>
      </div>
      <div className="cp-permit-field">
        <span className="cp-permit-label">Issued</span>
        <span className="cp-permit-value">{formatDate(permit.issuedDate)}</span>
      </div>
      <div className="cp-permit-field">
        <span className="cp-permit-label">{expiredUnsigned ? 'Expired' : 'Expires'}</span>
        <span className={`cp-permit-value${expiredUnsigned ? ' cp-permit-value--expired' : ''}`}>
          {formatDate(permit.expiredDate)}
        </span>
      </div>
      {signedOff && (
        <div className="cp-permit-field">
          <span className="cp-permit-label">Signed Off</span>
          <span className="cp-permit-value">{formatDate(`${signedOff}T00:00:00`)}</span>
        </div>
      )}
      <div className="cp-permit-field">
        <span className="cp-permit-label">Filing Reason</span>
        <span className="cp-permit-value">{permit.filingReason || '—'}</span>
      </div>
      {permit.jobDescription && (() => {
        // Legibility sprint (May 2026): strip DOB internal routing prefix
        // and sentence-case ALL CAPS filer text. See formatters.ts.
        const cleaned = cleanJobDescription(permit.jobDescription);
        if (!cleaned || sameDescription(projectDescription ?? '', cleaned)) return null;
        return (
          <div className="cp-permit-field cp-permit-field--column">
            <span className="cp-permit-label">Job Description</span>
            <span className="cp-permit-description-text">{cleaned}</span>
          </div>
        );
      })()}
    </>
  );
}

/** The rest of the permit's metadata. */
function DetailFields({ permit }: { permit: Permit }) {
  // Legibility sprint (May 2026): when the work_permit trailing
  // suffix is one we have a plain-English label for, show an info
  // icon next to the value. Suffixes we don't have a label for
  // (-CX, -EW on their own) show no icon — silence over admitting
  // the gap. See formatters.ts.
  const suffix = resolveWorkPermitSuffix(permit.workPermit, permit.workType);
  return (
  <div className="cp-permit-details">
    <div className="cp-permit-field">
      <span className="cp-permit-label">Work Permit</span>
      <span className="cp-permit-value">
        {permit.workPermit || '—'}
        {suffix && (
          <SuffixTooltip suffix={suffix.suffix} label={suffix.label} />
        )}
      </span>
    </div>
    <div className="cp-permit-field">
      <span className="cp-permit-label">Approved</span>
      <span className="cp-permit-value">{formatDate(permit.approvedDate)}</span>
    </div>
    {/* From one word to a long list of floors: below its label only when it
        doesn't fit beside it. */}
    <div className="cp-permit-field cp-permit-field--wrap">
      <span className="cp-permit-label">Work Location</span>
      <span className="cp-permit-value">{permit.workLocation || '—'}</span>
    </div>
    <div className="cp-permit-field">
      <span className="cp-permit-label">Estimated Job Cost</span>
      <span className={`cp-permit-value${permit.estimatedJobCost ? ' cp-permit-value--cost' : ''}`}>
        {formatCurrency(permit.estimatedJobCost)}
      </span>
    </div>
    <div className="cp-permit-field">
      <span className="cp-permit-label">Tracking Number</span>
      <span className="cp-permit-value">{permit.trackingNumber || '—'}</span>
    </div>
    <div className="cp-permit-field">
      <span className="cp-permit-label">Job Filing Number</span>
      <span className="cp-permit-value">{permit.jobFilingNumber || '—'}</span>
    </div>
    <div className="cp-permit-field">
      <span className="cp-permit-label">Sequence Number</span>
      <span className="cp-permit-value">{permit.sequenceNumber}</span>
    </div>
  </div>
  );
}

function isExpiredUnsigned(permit: Permit): boolean {
  return !permit.isActive && permit.permitStatus === 'Permit Issued';
}

const titleOf = (permit: Permit) => permit.workType || permit.workPermitText || 'Permit';

/**
 * A visitor's tap put a permit's details on screen: activation. openedFrom:
 * the permit's own card, or its heading when it's the only one there.
 */
export function trackPermitOpened(permit: Permit, bbl: string, openedFrom: 'card' | 'heading'): void {
  track(AnalyticsEvents.PERMIT_DETAILS_EXPANDED, {
    trackingNumber: permit.trackingNumber,
    bbl,
    permit_state: permit.isActive ? 'active' : 'past',
    opened_from: openedFrom,
  });
}

export function ChevronButton({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" className="cp-permit-chevron" onClick={onClick} aria-expanded={open} aria-label={label}>
      <span
        className="material-symbols-outlined"
        aria-hidden="true"
        style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
      >
        expand_more
      </span>
    </button>
  );
}

/** "Expires Dec 25, 2026", or '' when DOB has no date. */
function expiresText(permit: Permit): string {
  return permit.expiredDate ? `Expires ${formatDate(permit.expiredDate)}` : '';
}

/**
 * A permit inside a project card (story 29). Closed: work type, with its
 * expiration under it; a past one (story 30) has a quieter title and says its dates, like
 * "Structural" over "Sep 2023 to Dec 2023". Open: everything the permit card shows,
 * and its job description only when the project's (projectDescription) doesn't
 * say the same.
 *
 * When the project's title is already the work type, repeating it says
 * nothing: a past one shows just its dates, with the work type for screen
 * readers.
 *
 * only: the one permit under its heading. The heading opens and closes it, so
 * the card has no chevron, and a title only when the project's doesn't say it.
 * detailsInHtml: keep the closed details in the markup, hidden, so the server
 * HTML has them.
 */
export function NestedPermitCard({
  permit,
  bbl,
  projectTitle,
  projectDescription,
  signedOff,
  only = false,
  onExpand,
  detailsInHtml = false,
}: {
  permit: Permit;
  bbl: string;
  projectTitle?: string;
  projectDescription?: string;
  /** See permitSignOff. */
  signedOff?: string;
  only?: boolean;
  onExpand?: () => void;
  detailsInHtml?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const title = titleOf(permit);
  const titled = projectTitle?.toLowerCase() === title.toLowerCase();
  const dates = permit.isActive ? [expiresText(permit)].filter(Boolean) : pastDates(permit);
  const datesOnly = titled && !permit.isActive && dates.length > 0;
  const toggle = () => {
    setOpen(!open);
    if (!open) {
      trackPermitOpened(permit, bbl, 'card');
      onExpand?.();
    }
  };
  const className = `cp-permit-card cp-permit-card--nested${permit.isActive ? '' : ' cp-permit-card--past'}`;
  if (only) {
    return (
      <div className={className}>
        {!titled && (
          <div className="cp-permit-header">
            <span className="cp-permit-title">
              <span className="cp-permit-category">{title}</span>
            </span>
          </div>
        )}
        <div className="cp-permit-nested-body">
          <SummaryFields permit={permit} projectDescription={projectDescription} signedOff={signedOff} />
          <DetailFields permit={permit} />
        </div>
      </div>
    );
  }
  return (
    <div className={className}>
      <div className="cp-permit-header cp-card-toggle">
        <span className="cp-permit-title">
          <span className="cp-permit-title-line">
            {datesOnly ? (
              <span className="cp-permit-category">
                <span className="cp-sr-only">{title}: </span>
                {dates.join(' · ')}
              </span>
            ) : (
              <span className="cp-permit-category">{title}</span>
            )}
            {!open && !datesOnly && dates.length > 0 && (
              <>
                {' '}
                <span className="cp-permit-expires">{dates.join(' · ')}</span>
              </>
            )}
          </span>
        </span>
        <ChevronButton open={open} label={`${open ? 'Hide' : 'Show'} details for ${title} permit`} onClick={toggle} />
      </div>
      {(open || detailsInHtml) && (
        <div className="cp-permit-nested-body" hidden={!open}>
          <SummaryFields permit={permit} projectDescription={projectDescription} signedOff={signedOff} />
          <DetailFields permit={permit} />
        </div>
      )}
    </div>
  );
}

export default function PermitCard({ permit, expandable = false, onExpand }: PermitCardProps) {
  const [expanded, setExpanded] = useState(false);
  const title = titleOf(permit);

  const toggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) {
      track(AnalyticsEvents.PERMIT_DETAILS_EXPANDED, { trackingNumber: permit.trackingNumber });
      onExpand?.();
    }
  };

  return (
    <div className="cp-permit-card">
      {/* Summary — always visible */}
      <div className="cp-permit-summary">
        <div className="cp-permit-header">
          <span className="cp-permit-title">
            <span className="cp-permit-category">{title}</span>
          </span>
          {expandable && (
            <ChevronButton
              open={expanded}
              label={`${expanded ? 'Hide' : 'Show'} details for ${title} permit`}
              onClick={toggleExpand}
            />
          )}
        </div>
        <SummaryFields permit={permit} />
      </div>

      {/* Expanded metadata */}
      {expandable && expanded && <DetailFields permit={permit} />}
    </div>
  );
}
