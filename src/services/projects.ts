// ---------------------------------------------------------------------------
// projects.ts (story 29)
// The project behind a parcel's permits, from its DOB job filing. A permit is
// one piece of work; the job filing says what is being built. Pure functions:
// the API, the server render and the sheet all use them.
//
//   Type, size and stage: the job's initial filing (I1). Later filings (S, Z)
//     are per work type and never set the project's stage.
//   Where it stands (story 32): when it was approved, or filed, and one
//     status. Permit dates and sign-off dates are in the permits' cards.
//   Title of an alteration: its permits' work type when they share one
//     ("Curb cut"), or the shed, fence or scaffold it is only for.
//   Cost: the job's, not a permit's (jobCost in lib/jobFilings.ts).
//   Never used: owner.
// ---------------------------------------------------------------------------

import type { JobFiling, Permit, Project, ProjectKind } from '../types/index.js';
import { cleanJobDescription } from '../utils/formatters.js';

/** "Q01275800-S2" -> "Q01275800". */
export function jobNumberOf(jobFilingNumber: string | undefined): string {
  return (jobFilingNumber ?? '').trim().split('-')[0];
}

const KIND: Record<string, ProjectKind> = {
  'New Building': 'new_building',
  'ALT-CO - New Building with Existing Elements to Remain': 'new_building_existing',
  Alteration: 'alteration',
  'Alteration CO': 'alteration',
  'Full Demolition': 'demolition',
};

// ---- Status -----------------------------------------------------------------

const REVIEW = 'Main plans under DOB review';
const CHANGES = 'DOB asked for changes to the main plans';
const HOLD = 'On hold';
const REVOKE = 'DOB may revoke the approval';

/**
 * Every I1 filing_status in DOB NOW (December 2026) in plain words. null: the
 * dates already say it (approved, permits issued). A status DOB adds later
 * shows nothing rather than a DOB code.
 */
export const STATUS_TEXT: Readonly<Record<string, string | null>> = {
  'Permit Entire': null,
  'Permit Issued': null,
  Approved: null,
  'PAA Approved': null,

  // Its permits' cards say it, with the date.
  'LOC Issued': null,
  'QA Review for LOC': 'Sign-off under DOB review',
  'Inspection Complete': 'Inspection complete',
  'CO Issued': 'Certificate of occupancy issued',
  'TA Certificate of Operation Issued': 'Certificate of operation issued',
  'PA Certificate of Operation Issued': 'Certificate of operation issued',

  'Plan Examiner Review': REVIEW,
  'Pending Plan Examiner Assignment': REVIEW,
  'Chief Plan Examiner/ Assistant Chief Plan Examiner Review': REVIEW,
  'Pending CPE/ACPE Assignment': REVIEW,
  'Prof Cert QA Review': REVIEW,
  'Pending Prof Cert QA Assignment': REVIEW,
  'Pending QA Assignment': REVIEW,
  'SO Plan Examiner Review': REVIEW,
  'Pending SO PE Assignment': REVIEW,
  'Zoning Plan Examiner Review': REVIEW,
  'Pending Zoning Plan Examiner Assignment': REVIEW,
  'Loft Board Review': REVIEW,
  'Pending Loft Board Submission': REVIEW,
  'Awaiting Energy Approval': REVIEW,
  'Pending L2 Review': REVIEW,
  'Work Without Permit CPE/ACPE Review (LL 158/17)': REVIEW,
  'Permit Entire - BC/DBC Review': REVIEW,

  Objections: CHANGES,
  'QA Failed': CHANGES,
  'Loft Board QA Failed': CHANGES,
  Disapproved: CHANGES,
  'Permit Entire - BC/DBC Review Objections': CHANGES,

  Incomplete: 'Main application incomplete',
  'LL 158-2017-Denied': 'Main application denied',
  'Filing Withdrawn': 'Main application withdrawn',

  'On Hold': HOLD,
  'OnHold-NoGoodCheck': HOLD,
  'On Hold – Administrative Action': HOLD,
  'On Hold - Admin Review': HOLD,
  'On Hold - Pending Supersede of Applicant of Record': HOLD,
  'On Hold - Applicant Supersede Request Required': HOLD,
  'On Hold - Applicant of Record Withdrawn': HOLD,
  'On Hold - Special Inspector Withdrew': HOLD,
  'On Hold - Progress Inspector Withdrew': HOLD,
  'On Hold - Pending Supersede of Special Inspector': HOLD,
  'On Hold - Pending Supersede of Progress Inspector': HOLD,
  'On Hold - Pending Withdrawal of Special Inspector': HOLD,
  'On Hold - Pending Withdrawal of Progress Inspector': HOLD,
  'On Hold – Pending Withdrawal of TR': HOLD,
  'On Hold – Pending Supersede of Owner': HOLD,

  'Intent to Revoke': REVOKE,
  'Intent to Revoke - Audit Review in Progress': REVOKE,
  Revoked: 'Approval revoked',
};

// DOB pads some values ("On Hold  - Applicant Supersede Request Required").
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

// ---- Values -----------------------------------------------------------------

/** A positive number, or null for empty, zero or not a number. */
function positive(v: string | null | undefined): number | null {
  const n = Number(v);
  return v && Number.isFinite(n) && n > 0 ? n : null;
}

/** Height, unless it can't be right for that many stories (DOB has 9,917 ft). */
function plausibleHeight(height: number | null, stories: number | null): number | null {
  if (!height || !stories) return null;
  const perStory = height / stories;
  return perStory >= 7 && perStory <= 60 ? height : null;
}

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** Houses for one to three families have homes; bigger buildings, apartments. */
function unitWords(buildingType: string | null | undefined): [string, string] {
  return isFamily(buildingType) ? ['home', 'homes'] : ['apartment', 'apartments'];
}
const isFamily = (buildingType: string | null | undefined) => /family/i.test(buildingType ?? '');

/**
 * A small one-story building with no homes: a garage or a shed. Some garages
 * are filed with the house's homes (180 sq ft, 2 homes): under 150 sq ft for
 * each, they can't be there.
 */
function buildingOf(f: JobFiling): NonNullable<Project['building']> {
  const units = f.proposed_units?.trim() ? Number(f.proposed_units) : NaN;
  const area = positive(f.floor_area);
  const stories = positive(f.proposed_stories);
  return {
    stories,
    units: units >= 0 ? units : null,
    family: isFamily(f.building_type),
    garage: stories === 1 && area !== null && area <= 1000 && (units === 0 || area / units < 150),
  };
}

/**
 * Several new buildings on one lot (story 39), or null when there's one:
 *   "3 new buildings of 12, 30 and 40 stories, with 1,023 apartments."
 *   "5 new buildings of 2 to 14 stories, with 310 apartments."
 * The stories or the homes are left out when any building's are missing:
 * never an incomplete total. A house's garage isn't another building.
 */
export function describeBuildings(projects: Project[]): string | null {
  const all = mainBuildings(projects).map((p) => p.building!);
  if (all.length < 2) return null;

  const stories = [...new Set(all.map((b) => b.stories))].sort((a, b) => (a ?? 0) - (b ?? 0));
  const last = stories.at(-1);
  let height = '';
  if (last && !stories.includes(null)) {
    const range = all.length > 3 && stories.length > 1
      ? `${stories[0]} to ${last}`
      : [stories.slice(0, -1).join(', '), last].filter(Boolean).join(' and ');
    height = ` of ${range} ${last === 1 ? 'story' : 'stories'}`;
  }

  const units = all.some((b) => b.units === null) ? 0 : all.reduce((n, b) => n + b.units!, 0);
  // "Homes" covers both, when some are apartments.
  const [one, many] = unitWords(all.some((b) => b.units && b.family) ? 'family' : '');
  const homes = units ? `${height ? ',' : ''} with ${count(units, one, many)}` : '';
  return `${all.length} new buildings${height}${homes}.`;
}

/** The new buildings, without the garages of those with homes. */
export function mainBuildings(projects: Project[]): Project[] {
  const all = projects.filter((p) => p.building);
  const main = all.filter((p) => !p.building!.garage);
  return main.some((p) => p.building!.units) ? main : all;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function monthYear(iso: string): string {
  return `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
}

const isDay = (s: string | null | undefined): s is string => /^\d{4}-(0[1-9]|1[0-2])-\d{2}/.test(s ?? '');

// ---- Job descriptions -------------------------------------------------------

/** A DOB job description, ready to read. */
function tidyDescription(raw: string | null | undefined): string {
  const text = cleanJobDescription(raw ?? '').replace(/\s+/g, ' ').trim();
  // DOB cuts descriptions at 255 characters, often mid-sentence.
  return (raw ?? '').length >= 250 && !/[.!?)]$/.test(text) ? `${text}…` : text;
}

const comparable = (s: string) => s.toLowerCase().replace(/[\s\p{P}]+/gu, ' ').trim();

/**
 * Whether two descriptions say the same: equal but for case, spaces and
 * punctuation, or one is the beginning of the other.
 */
export function sameDescription(a: string, b: string): boolean {
  const [x, y] = [comparable(a), comparable(b)];
  return Boolean(x && y) && (x.startsWith(y) || y.startsWith(x));
}

/**
 * The description a project card shows: the filing's, or a longer version of
 * it from one of its permits. '' when the card has none, as in new buildings.
 */
export function cardDescription(project: Project, permits: Permit[]): string {
  if (!project.description) return '';
  let longest = project.description;
  for (const p of permits) {
    const text = tidyDescription(p.jobDescription);
    if (sameDescription(text, project.description) && comparable(text).length > comparable(longest).length) longest = text;
  }
  return longest;
}

// ---- Project ----------------------------------------------------------------

/** Work types that only protect or give access to the site. */
const SITE_NOUN: Record<string, string> = {
  'Sidewalk Shed': 'sidewalk shed',
  'Construction Fence': 'construction fence',
  'Supported Scaffold': 'scaffold',
  'Suspended Scaffold': 'scaffold',
};

/** Too broad to say what a project is. */
const NEVER_TITLE = new Set(['General Construction', 'Protection and Mechanical Methods']);

const sentenceCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();

/** "Curb cut", "Sidewalk shed and scaffold", or "Alteration". */
function alterationTitle(workTypes: string[]): string {
  const types = [...new Set(workTypes.filter(Boolean))];
  if (types.length === 1 && !NEVER_TITLE.has(types[0])) return sentenceCase(types[0]);
  if (types.length > 1 && types.every((t) => t in SITE_NOUN)) {
    const nouns = [...new Set(types.map((t) => SITE_NOUN[t]))].sort((a, b) =>
      a === 'sidewalk shed' ? -1 : b === 'sidewalk shed' ? 1 : a.localeCompare(b),
    );
    const last = nouns.pop()!;
    return sentenceCase(nouns.length ? `${nouns.join(', ')} and ${last}` : last);
  }
  return 'Alteration';
}

/**
 * The project a filing describes, or null for a job type that builds nothing.
 * workTypes: those of the job's active permits, or past ones when none is.
 * state: permitsState of the same permits.
 */
export function projectFromFiling(
  f: JobFiling,
  workTypes: string[] = [],
  state = '',
): Project | null {
  const kind = KIND[squash(f.job_type ?? '')];
  if (!kind) return null;

  const stories = positive(f.proposed_stories);
  const wasStories = positive(f.existing_stories);
  const units = positive(f.proposed_units);
  const wasUnits = positive(f.existing_units);
  const [one, many] = unitWords(f.building_type);
  const facts: string[] = [];
  let title: string;
  let description = '';
  let sentence: string;

  if (kind === 'new_building' || kind === 'new_building_existing') {
    title = 'New building';
    if (stories) facts.push(count(stories, 'story', 'stories'));
    const height = plausibleHeight(positive(f.proposed_height), stories);
    if (height) facts.push(`${Math.round(height).toLocaleString('en-US')} ft`);
    if (units) facts.push(count(units, one, many));
    const area = Math.round(positive(f.floor_area) ?? 0);
    if (area) facts.push(`${area.toLocaleString('en-US')} sq ft`);
    if (kind === 'new_building_existing') description = 'Keeps parts of the existing building.';
    sentence = `${stories ? `${stories}-story new building` : 'New building'}${units ? ` with ${count(units, one, many)}` : ''}.`;
  } else if (kind === 'demolition') {
    title = wasStories ? `Demolition of ${/^(8|11$|18$)/.test(String(wasStories)) ? 'an' : 'a'} ${wasStories}-story building` : 'Demolition';
    sentence = `${title}.`;
  } else {
    title = alterationTitle(workTypes);
    description = tidyDescription(f.job_description);
    if (stories && wasStories && stories !== wasStories) {
      facts.push(`From ${wasStories} to ${count(stories, 'story', 'stories')}`);
    }
    // Filers leave 0 on plain alterations that touch no homes; only one that
    // changes the certificate of occupancy can really go from none to some.
    const homes = wasUnits ?? (squash(f.job_type ?? '') === 'Alteration CO' && f.existing_units?.trim() === '0' ? 0 : null);
    if (units && homes !== null && units !== homes) {
      facts.push(`From ${homes.toLocaleString('en-US')} to ${count(units, one, many)}`);
    }
    sentence = 'Alteration.';
  }

  return {
    jobNumber: f.job_number,
    jobType: squash(f.job_type ?? ''),
    kind,
    title,
    siteOnly: workTypes.length > 0 && workTypes.every((t) => t in SITE_NOUN),
    facts,
    description,
    stage: stageOf(f, state),
    signedOff: signOffOf(f),
    cost: Math.round(positive(f.cost) ?? 0),
    ...(kind === 'new_building' || kind === 'new_building_existing' ? { building: buildingOf(f) } : {}),
    sentence,
    filedDate: isDay(f.filing_date) ? f.filing_date.slice(0, 10) : '',
  };
}

/** The day DOB signed the initial filing off, or ''. */
export function signOffOf(f: JobFiling | undefined): string {
  return /^(LOC|CO) Issued$/.test(squash(f?.filing_status ?? '')) && isDay(f!.signoff_date) ? f!.signoff_date.slice(0, 10) : '';
}

/**
 * The day a permit was signed off, or ''. The date is the initial filing's
 * (signOffOf), so only that filing's permits get one.
 */
export function permitSignOff(permit: Permit, filingSignedOff: string): string {
  return permit.permitStatus === 'Signed-off' && /-I1$/.test(permit.jobFilingNumber) ? filingSignedOff : '';
}

/** Where a project's permits stand, for its status line. */
export function permitsState(permits: Permit[]): string {
  const one = permits.length === 1;
  const active = permits.filter((p) => p.isActive).length;
  if (active) return active === 1 ? 'Permit active' : 'Permits active';
  const signed = permits.filter((p) => p.permitStatus === 'Signed-off').length;
  if (!permits.length) return '';
  if (signed === permits.length) return one ? 'Permit signed off' : 'All permits signed off';
  if (signed) return 'Partly signed off';
  return 'Expired, not signed off';
}

/** When it was approved (filed, before that), then one status. */
function stageOf(f: JobFiling, state: string): Array<[string, string]> {
  const date: [string, string] = isDay(f.approved_date)
    ? ['Approved', monthYear(f.approved_date)]
    : ['Filed', isDay(f.filing_date) ? monthYear(f.filing_date) : ''];
  const status = squash(f.filing_status ?? '');
  // The whole job's status, when it says more than its permits do.
  const text = STATUS_TEXT[status] ?? null;
  const own = text && status === 'CO Issued' && isDay(f.signoff_date) ? `${text} ${monthYear(f.signoff_date)}` : text;
  const rows: Array<[string, string]> = [date, ['Status', own ?? state]];
  return rows.filter(([, value]) => value);
}

/**
 * Projects with actual work first, and those only for a shed, fence or
 * scaffold last. In each group, new buildings first, then the most recent job.
 */
export function sortProjects(projects: Project[]): Project[] {
  const rank = (p: Project) => (p.kind === 'new_building' || p.kind === 'new_building_existing' ? 0 : 1);
  return [...projects].sort(
    (a, b) =>
      Number(a.siteOnly) - Number(b.siteOnly) ||
      rank(a) - rank(b) || b.filedDate.localeCompare(a.filedDate) || a.jobNumber.localeCompare(b.jobNumber),
  );
}

export interface PermitGroup {
  /** null: permits whose filing isn't in DOB's dataset. */
  project: Project | null;
  /** Each permit with its position in the parcel's active permits. */
  permits: Array<{ permit: Permit; index: number }>;
}

/** Active permits under their project; the ones with no filing come last. */
export function groupPermitsByProject(permits: Permit[], projects: Project[] = []): PermitGroup[] {
  const groups = new Map<string, PermitGroup>(
    projects.map((p) => [p.jobNumber, { project: p, permits: [] }]),
  );
  const other: PermitGroup = { project: null, permits: [] };
  permits.forEach((permit, index) => {
    (groups.get(jobNumberOf(permit.jobFilingNumber)) ?? other).permits.push({ permit, index });
  });
  return [...groups.values(), other].filter((g) => g.permits.length > 0);
}

// ---- Renewals (story 32) -------------------------------------------------------

/** The kind of work each permit number ending stands for, in DOB's words. */
const SUFFIX_TYPE: Readonly<Record<string, string>> = {
  AN: 'Antenna', BE: 'Boiler Equipment', CC: 'Curb Cut', EA: 'Earth Work', FD: 'Full Demolition', FN: 'Construction Fence',
  FO: 'Foundation', GC: 'General Construction', GR: 'Green Roof', MS: 'Mechanical Systems', PL: 'Plumbing',
  PM: 'Protection and Mechanical Methods', PMM: 'Protection and Mechanical Methods', SC: 'Suspended Scaffold',
  SD: 'Standpipe', SE: 'Support of Excavation', SF: 'Supported Scaffold', SG: 'Sign', SH: 'Sidewalk Shed', SL: 'Solar',
  SP: 'Sprinklers', ST: 'Structural',
};

/**
 * The permit's own kind of work. A filing for plumbing and sprinklers has a
 * -PL and an -SP permit, and DOB lists both kinds under each: the number says
 * which one it is.
 */
function ownType(workPermit: string, types: string[]): string {
  for (const code of workPermit.split('-').slice(2)) {
    const type = SUFFIX_TYPE[code.trim().toUpperCase()];
    if (type && types.includes(type)) return type;
  }
  return types[0] ?? '';
}

/** The kinds of work it covers, its own first: all only when one permit is for the lot (-GC-CX, -FO-EA). */
export function covers(p: Permit): string[] {
  const others = (p.workTypes ?? []).filter((t) => t !== p.workType);
  return /-(CX|FO-EA)$/i.test(p.workPermit ?? '') ? [p.workType, ...others] : [p.workType];
}

/** What a permit's card is called: "Plumbing", "Foundation and Earth Work". */
export function permitName(p: Permit): string {
  const kinds = covers(p);
  if (kinds.length === 1) return p.workType || p.workPermitText || 'Permit';
  return `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}`;
}

/** Every kind of work its filing lists: what a project's title goes by. */
export const filedTypes = (permits: Permit[]): string[] => permits.flatMap((p) => p.workTypes ?? [p.workType]);

/**
 * One permit per permit number. DOB has a row per kind of work, and adds them
 * again each time a permit is renewed, under the same number. Each permit
 * keeps the dates, status and contractor of its latest period (an active one
 * before any other), in the place of its first row.
 *
 * renewals comes from DOB's sequence number, since some rows are missing;
 * firstIssued only from the first period, so it never passes off a renewal as
 * the start. Safe to run again on its own result with more rows.
 */
export function mergeRenewals(permits: Permit[]): Permit[] {
  const groups = new Map<string, Permit[]>();
  for (const p of permits) {
    const key = p.workPermit || `${p.trackingNumber}|${p.issuedDate}|${p.workType}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const seq = (p: Permit) => p.sequenceNumber || 0;
  return [...groups.values()].map((periods) => {
    const latest = periods.reduce((a, b) => {
      const later =
        Number(b.isActive) - Number(a.isActive) ||
        seq(b) - seq(a) ||
        (b.issuedDate || '').localeCompare(a.issuedDate || '') ||
        (b.expiredDate || '').localeCompare(a.expiredDate || '');
      return later > 0 ? b : a;
    });
    const renewals = Math.max(...periods.map((p) => p.renewals ?? Math.max(seq(p) - 1, 0)));
    const first = periods
      .flatMap((p) => [p.firstIssued, seq(p) === 1 ? p.issuedDate : ''])
      .filter((d): d is string => isDay(d))
      .sort()[0];
    const workTypes = [
      ...new Set(periods.filter((p) => seq(p) === seq(latest)).flatMap((p) => p.workTypes ?? [p.workType])),
    ].filter(Boolean);
    return { ...latest, workType: ownType(latest.workPermit, workTypes), workTypes, renewals, ...(first ? { firstIssued: first } : {}) };
  });
}

// ---- Past permits (story 30) --------------------------------------------------

export interface PastGroup {
  /** null: permits whose filing isn't in DOB's dataset. */
  project: Project | null;
  /** Newest first. */
  permits: Permit[];
}

const issuedDay = (p: Permit) => (isDay(p.issuedDate) ? p.issuedDate.slice(0, 10) : '');

/** Newest first by issue date; never issued last. */
const newestFirst = (permits: Permit[]) =>
  [...permits].sort((a, b) => issuedDay(b).localeCompare(issuedDay(a)));

/**
 * Splits a parcel's past permits by project. byProject: those of projects
 * with active permits, by job number, shown inside their card. finished: the
 * rest, for Permit History, by their most recent permit, with the ones that
 * have no filing last. Joined by job number only, never by description.
 */
export function groupPastPermits(
  past: Permit[],
  active: Project[] = [],
  filings: JobFiling[] = [],
): { byProject: Map<string, Permit[]>; finished: PastGroup[] } {
  const byJob = new Map<string, Permit[]>();
  for (const p of newestFirst(past)) {
    const job = jobNumberOf(p.jobFilingNumber);
    byJob.set(job, [...(byJob.get(job) ?? []), p]);
  }

  const byProject = new Map<string, Permit[]>();
  for (const { jobNumber } of active) {
    const permits = byJob.get(jobNumber);
    if (permits) byProject.set(jobNumber, permits);
    byJob.delete(jobNumber);
  }

  const filed = new Map(filings.map((f) => [f.job_number, f]));
  const finished: PastGroup[] = [];
  const other: Permit[] = [];
  // Map order: by each job's most recent permit, since past was sorted.
  for (const [job, permits] of byJob) {
    const filing = filed.get(job);
    const project = filing
      ? projectFromFiling(
          filing,
          filedTypes(permits),
          permitsState(permits),
        )
      : null;
    if (project) finished.push({ project, permits });
    else other.push(...permits);
  }
  if (other.length) finished.push({ project: null, permits: newestFirst(other) });
  return { byProject, finished };
}

/**
 * "Sep 2023 to Dec 2023", or "Issued Jul 2023 · Signed off": alone, the date
 * would read as the sign-off's. Issue and expiration
 * are the two dates DOB records; neither says when the work ended.
 */
export function pastDates(p: Permit): string[] {
  const issued = isDay(p.issuedDate) ? monthYear(p.issuedDate) : '';
  if (p.permitStatus === 'Signed-off') return [issued && `Issued ${issued}`, 'Signed off'].filter(Boolean);
  const expired = isDay(p.expiredDate) ? monthYear(p.expiredDate) : '';
  if (issued && expired && issued !== expired) return [`${issued} to ${expired}`];
  if (issued) return [`Issued ${issued}`];
  return expired ? [`Expired ${expired}`] : [];
}

// ---- Meta description --------------------------------------------------------

const DESCRIPTION_MAX = 160;

/**
 * The page description when there is a card: the summary, with an
 * alteration's own description when it fits whole. The date permits run
 * through is left out here: with no card beside it, next to the building's
 * size it reads like a completion date.
 */
export function describeWithProject(project: Project, summary: string | null | undefined): string {
  const text = (summary ?? project.sentence).replace(
    /\s*(The permit runs|Permits run) through [A-Z][a-z]+ \d{4}\.$/,
    '',
  );
  if (project.kind !== 'alteration' || !project.description) return text;
  const first = project.description.split(/(?<=[.!?])\s+|;\s+/)[0].replace(/[.,;:\s]+$/, '');
  if (!first) return text;
  // A shed, fence or scaffold is named by its title instead of "Alteration".
  const named = text.startsWith(`${project.title}.`) ? project.title : 'Alteration';
  const what = `${named}: ${/^[A-Z]{2,}\b/.test(first) ? first : first.charAt(0).toLowerCase() + first.slice(1)}.`;
  const full = text.startsWith(`${named}.`)
    ? what + text.slice(named.length + 1)
    : text.replace(/^Alteration(?:, now at|, for [^.]*\.)/, (m) => (m.endsWith('at') ? `${what} Now at` : what));
  return full.length <= DESCRIPTION_MAX ? full : text;
}
