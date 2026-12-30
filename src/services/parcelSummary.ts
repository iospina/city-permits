// ---------------------------------------------------------------------------
// parcelSummary.ts (story 25)
// One or two sentences that say what is happening at a parcel, built from
// its permits by fixed rules. No model, no network: the nightly sync, the
// server render and the browser all run this same function, so they agree.
//
// Active permits:
//   "<Opening>, now at the <stage> stage. Permits run through <Month YYYY>."
//   Opening is "New building" ONLY when the description of at least one
//   active permit cites a new building (NB) job, e.g. "in conjunction with
//   NEW BUILDING # Q00536309-I1" or "NB # ...". Otherwise the neutral
//   "Work here is at the <stage> stage." Reading free text is fragile, so
//   this is the only thing taken from descriptions: never stories or use.
//   Stage: the work types of the most recently issued active permits (those
//   issued within 14 days of the newest), leaving out site protection
//   (sidewalk shed, fence, scaffolds), two named; with more: "a, b and other stages".
//   Only protection permits: "Permits here are for a sidewalk shed."
//   The date is the latest expiration among active permits. It says when
//   permits run through, never when work will finish.
// With projects (story 29), it names the first one, in card order, from its
// filing, and its stage comes from that project's own permits:
//   "27-story new building with 560 apartments. Now at the foundation stage."
//   "Alteration, now at the plumbing stage." / "Sidewalk shed."
//   "Demolition of a 1-story building."
//   Several new buildings (story 39) are named together, with no stage, since
//   each has its own: "3 new buildings of 12, 30 and 40 stories, with 1,023
//   apartments." A house and its garage: the house.
//   Then the date as above, across all active permits. How many projects there
//   are is said by the totals under the section title, not here.
// Only past permits:
//   "The most recent permit here, for plumbing, ran through November 2026."
//   (Expired and signed-off permits don't say when work ended, only when
//   the permit ran through.)
// No permits: null, and no card.
// ---------------------------------------------------------------------------

import type { JobFiling, Parcel, Permit, Project } from '../types/index.js';
import { isPermitActive } from './permitStatus.js';
import { covers, describeBuildings, jobNumberOf, mainBuildings, mergeRenewals, permitSignOff, signOffOf } from './projects.js';

/** Work type -> the noun used in the stage phrase. */
const STAGE_NOUN: Record<string, string> = {
  'General Construction': 'general construction',
  Plumbing: 'plumbing',
  'Mechanical Systems': 'mechanical',
  Structural: 'structural',
  Sprinklers: 'sprinkler',
  Foundation: 'foundation',
  Sign: 'sign',
  Solar: 'solar',
  'Earth Work': 'earthwork',
  Standpipe: 'standpipe',
  'Boiler Equipment': 'boiler',
  'Curb Cut': 'curb cut',
  Antenna: 'antenna',
  'Support of Excavation': 'excavation support',
  'Full Demolition': 'demolition',
  'Green Roof': 'green roof',
};

/** Site protection: never "the stage" of the work. */
const PROTECTION: Record<string, string> = {
  'Sidewalk Shed': 'a sidewalk shed',
  'Construction Fence': 'a construction fence',
  'Supported Scaffold': 'a scaffold',
  'Suspended Scaffold': 'a scaffold',
  'Protection and Mechanical Methods': 'protection for neighboring buildings',
};

/** Past-permit phrase for a work type ("for plumbing"). */
const PAST_NOUN: Record<string, string> = {
  ...STAGE_NOUN,
  'Mechanical Systems': 'mechanical systems',
  Sprinklers: 'sprinklers',
  Sign: 'a sign',
  Solar: 'solar panels',
  'Boiler Equipment': 'a boiler',
  'Curb Cut': 'a curb cut',
  Antenna: 'an antenna',
  'Green Roof': 'a green roof',
  'Sidewalk Shed': 'a sidewalk shed',
  'Construction Fence': 'a construction fence',
  'Supported Scaffold': 'a scaffold',
  'Suspended Scaffold': 'a scaffold',
  'Protection and Mechanical Methods': 'protection for neighboring buildings',
};

/** A new building (NB) job cited in a permit's description. */
const NB_CITATION = /\bnew\s+building\b|\bNB\s*#/i;

const STAGE_WINDOW_DAYS = 14;
const MAX_STAGE_TYPES = 2;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function day(s: string): string {
  const d = (s || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '';
}

function monthYear(d: string): string {
  return `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
}

function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
}

/** "a", "a and b", "a, b and c". */
function list(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/** The most recently issued permit; undefined when none has a date. */
function latestIssued(permits: Permit[]): Permit | undefined {
  return permits
    .filter((p) => day(p.issuedDate))
    .sort((a, b) => day(b.issuedDate).localeCompare(day(a.issuedDate)))[0];
}

/** Work types that read badly before "permit" as DOB writes them. */
const PERMIT_NAME: Record<string, string> = { Sprinklers: 'Sprinkler', 'Earth Work': 'Earthwork' };

const shortMonthYear = (d: string) => `${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${d.slice(0, 4)}`;

/**
 * What a parcel with nothing active has, for the page title and the shared
 * image (story 31):
 *   "Boiler equipment permit, signed off Jan 2026", "Plumbing permit, expired Mar 2026"
 *   "Past permits, latest for plumbing"
 * Never a number: permits older than the table's 2 years load after the page.
 * The sign-off date is the initial filing's, so only its own permits get one.
 */
export function describePastPermits(permits: Permit[], filings: JobFiling[] = []): string {
  const last = latestIssued(permits) ?? permits[0];
  if (!last) return 'No active permits';
  if (permits.length > 1) {
    const noun = PAST_NOUN[last.workType] ?? last.workType.toLowerCase();
    return noun ? `Past permits, latest for ${noun}` : 'Past permits';
  }

  const type = (PERMIT_NAME[last.workType] ?? last.workType).trim();
  const what = type ? `${type.charAt(0).toUpperCase()}${type.slice(1).toLowerCase()} permit` : 'Permit';
  if (last.permitStatus === 'Signed-off') {
    const filing = filings.find((f) => f.job_number === jobNumberOf(last.jobFilingNumber));
    const signed = permitSignOff(last, signOffOf(filing));
    return signed ? `${what}, signed off ${shortMonthYear(signed)}` : `${what}, signed off`;
  }
  const expired = day(last.expiredDate);
  return expired ? `${what}, expired ${shortMonthYear(expired)}` : what;
}

export function summarizeParcel(parcel: Parcel, now: Date = new Date()): string | null {
  // The nightly sync passes raw rows: a renewal isn't another permit.
  const all = mergeRenewals(
    [...parcel.activePermits, ...parcel.permitHistory].map((p) => ({
      ...p,
      isActive: isPermitActive(p.permitStatus, p.expiredDate, now),
    })),
  );
  if (all.length === 0) return null;
  const active = all.filter((p) => p.isActive);

  if (active.length === 0) {
    const last = latestIssued(all);
    const ran = last && day(last.expiredDate);
    if (!last || !ran) return null;
    const noun = PAST_NOUN[last.workType] ?? last.workType.toLowerCase();
    return `The most recent permit here, for ${noun}, ran through ${monthYear(ran)}.`;
  }

  const through = active.map((p) => day(p.expiredDate)).filter(Boolean).sort().at(-1);
  const runs = through
    ? active.length === 1
      ? ` The permit runs through ${monthYear(through)}.`
      : ` Permits run through ${monthYear(through)}.`
    : '';

  // One entry per kind of work the permits cover.
  const kinds = active.flatMap((p) => covers(p).map((workType) => ({ ...p, workType })));
  if (parcel.projects?.length) return `${projectOpening(parcel.projects, kinds)}${runs}`;

  const work = kinds.filter(isWork);
  if (work.length === 0) {
    const protection = protectionOf(kinds);
    if (protection.length === 0) return runs.trim() || null;
    return `Permits here are for ${list(protection)}.${runs}`;
  }

  const phrase = stagePhrase(work);
  const nb = active.some((p) => NB_CITATION.test(p.jobDescription || ''));
  const opening = nb
    ? `New building, now at the ${phrase}.`
    : `Work here is at the ${phrase}.`;
  return `${opening}${runs}`;
}

const isWork = (p: Permit) => !(p.workType in PROTECTION) && Boolean(day(p.issuedDate));

const protectionOf = (permits: Permit[]) =>
  unique(permits.map((p) => PROTECTION[p.workType]).filter((x): x is string => Boolean(x)));

/** "foundation and general construction stage", from the newest work permits. */
function stagePhrase(work: Permit[]): string {
  const newest = work.map((p) => day(p.issuedDate)).sort().at(-1)!;
  const stage = unique(
    [...work]
      .filter((p) => daysBetween(day(p.issuedDate), newest) <= STAGE_WINDOW_DAYS)
      .sort((a, b) => day(b.issuedDate).localeCompare(day(a.issuedDate)))
      .map((p) => STAGE_NOUN[p.workType] ?? p.workType.toLowerCase()),
  );
  // More than two: "a, b and other stages", so nothing hangs off "stage".
  return stage.length > MAX_STAGE_TYPES
    ? `${stage.slice(0, MAX_STAGE_TYPES).join(', ')} and other stages`
    : `${list(stage)} stage`;
}

/** What the first project is, and its stage. */
function projectOpening(projects: Project[], active: Permit[]): string {
  if (projects[0].building) {
    const several = describeBuildings(projects);
    if (several) return several;
  }
  const first = projects[0].building ? mainBuildings(projects)[0] : projects[0];
  const own = active.filter((p) => jobNumberOf(p.jobFilingNumber) === first.jobNumber);
  const work = own.filter(isWork);

  let opening = first.sentence;
  if (first.kind === 'alteration') {
    const protection = protectionOf(own);
    if (work.length) opening = `Alteration, now at the ${stagePhrase(work)}.`;
    // Same words as the card's title: "Sidewalk shed."
    else if (first.siteOnly) opening = `${first.title}.`;
    else if (protection.length) opening = `Alteration, for ${list(protection)}.`;
  } else if (first.kind !== 'demolition' && work.length) {
    opening += ` Now at the ${stagePhrase(work)}.`;
  }
  return opening;
}

/**
 * Stable fingerprint of a parcel's permits, so the nightly sync regenerates
 * a summary only when they change. Order-independent.
 */
export function permitsFingerprint(parcel: Parcel): string {
  return [...parcel.activePermits, ...parcel.permitHistory]
    .map((p) =>
      [p.workPermit, p.trackingNumber, p.permitStatus, day(p.issuedDate), day(p.expiredDate), p.workType, p.jobDescription].join('|'),
    )
    .sort()
    .join('\n');
}

// ---------------------------------------------------------------------------
// Emphasis: the parts of a summary set in medium on the sheet. Works on the
// finished text, so stored summaries and computed ones read the same.
// Medium: "New building" (with its stories), "Alteration", "Demolition", the kinds of work, and the dates. Articles and
// "and other stages" stay regular.
// ---------------------------------------------------------------------------

export type SummaryPart = { text: string; em: boolean };

const EMPHASIS_TERMS = [
  ...new Set(
    [...Object.values(STAGE_NOUN), ...Object.values(PAST_NOUN), ...Object.values(PROTECTION)].map((t) =>
      t.replace(/^(a|an) /, ''),
    ),
  ),
  'Alteration',
  'Demolition',
  'Sidewalk shed',
  'Construction fence',
  'Supported scaffold',
  'Suspended scaffold',
].sort((a, b) => b.length - a.length);

const EMPHASIS = new RegExp(
  `(?<![\\w])(${[
    `(?:${MONTHS.join('|')}) \\d{4}`,
    '(?:\\d+-story |\\d+ )?[Nn]ew buildings?',
    ...EMPHASIS_TERMS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
  ].join('|')})(?![\\w])`,
  'g',
);

export function summaryParts(summary: string): SummaryPart[] {
  const parts: SummaryPart[] = [];
  let last = 0;
  for (const m of summary.matchAll(EMPHASIS)) {
    if (m.index! > last) parts.push({ text: summary.slice(last, m.index), em: false });
    parts.push({ text: m[0], em: true });
    last = m.index! + m[0].length;
  }
  if (last < summary.length) parts.push({ text: summary.slice(last), em: false });
  return parts;
}
