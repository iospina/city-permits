// ---------------------------------------------------------------------------
// PermitCard.tsx
// A permit inside a project card (story 29): one permit with its renewals
// (story 32), backing up what the project says. It has only what belongs to
// the permit: its status and dates, its renewals, its contractor and its
// number. Cost, approval, location and description are the filing's.
// ---------------------------------------------------------------------------

import { useState, type ReactNode } from 'react';
import type { Permit } from '../types';
import { track, AnalyticsEvents } from '../services/analytics';
import { resolveWorkPermitSuffix, formatCompany, formatSuffixTooltip } from '../utils/formatters';
import { pastDates } from '../services/projects';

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

function Field({ label, expired = false, children }: { label: string; expired?: boolean; children: ReactNode }) {
  return (
    <div className="cp-permit-field">
      <span className="cp-permit-label">{label}</span>
      <span className={`cp-permit-value${expired ? ' cp-permit-value--expired' : ''}`}>{children}</span>
    </div>
  );
}

/** Everything a permit's card says. signedOff: the day, when DOB gives it. */
function PermitFields({ permit, signedOff = '' }: { permit: Permit; signedOff?: string }) {
  const expiredUnsigned = isExpiredUnsigned(permit);
  const renewals = permit.renewals ?? 0;
  const contractor = formatCompany(permit.contractor);
  // Suffixes with no plain-English label (-CX, -EW alone) show no icon.
  const suffix = resolveWorkPermitSuffix(permit.workPermit, permit.workType);
  return (
    <>
      <Field label="Work Status">
        {/* Expired permits read "Permit Issued" as plain text, like active
            ones; the date's label says Expired. */}
        {!permit.isActive && permit.permitStatus && !expiredUnsigned ? (
          <StatusTag status={permit.permitStatus} />
        ) : (
          permit.permitStatus || '—'
        )}
      </Field>
      <Field label="Issued">{formatDate(permit.issuedDate)}</Field>
      <Field label={expiredUnsigned ? 'Expired' : 'Expires'} expired={expiredUnsigned}>
        {formatDate(permit.expiredDate)}
      </Field>
      {signedOff && <Field label="Signed Off">{formatDate(`${signedOff}T00:00:00`)}</Field>}
      {renewals > 0 && permit.firstIssued && <Field label="First Issued">{formatDate(permit.firstIssued)}</Field>}
      {renewals > 0 && <Field label="Renewed">{renewals === 1 ? '1 time' : `${renewals} times`}</Field>}
      <div className="cp-permit-details">
        {contractor && <Field label="Contractor">{contractor}</Field>}
        <Field label="Work Permit">
          {permit.workPermit || '—'}
          {suffix && <SuffixTooltip suffix={suffix.suffix} label={suffix.label} />}
        </Field>
      </div>
    </>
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
 * "Structural" over "Sep 2023 to Dec 2023", always of its latest period.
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
  signedOff,
  only = false,
  onExpand,
  detailsInHtml = false,
}: {
  permit: Permit;
  bbl: string;
  projectTitle?: string;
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
          <PermitFields permit={permit} signedOff={signedOff} />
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
          <PermitFields permit={permit} signedOff={signedOff} />
        </div>
      )}
    </div>
  );
}
