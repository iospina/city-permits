// ---------------------------------------------------------------------------
// Permit — used by the UI
// Matches the Build Data Schema exactly.
// ---------------------------------------------------------------------------
export interface Permit {
  /** DOB's per-permit identifier (e.g. "B01365390-S1-ST"). Useful for
   *  cross-referencing in DOB NOW directly. */
  workPermit: string;
  trackingNumber: string;
  jobFilingNumber: string;
  sequenceNumber: number;
  permitStatus: string;
  workPermitText: string;
  filingReason: string;
  workType: string;
  workLocation: string;
  jobDescription: string;
  estimatedJobCost: number;
  approvedDate: string;
  issuedDate: string;
  expiredDate: string;
  isActive: boolean;
  /** The company doing the work, as DOB writes it. */
  contractor?: string;
  /** Every kind of work on its rows, set by mergeRenewals; workType is the permit's own. */
  workTypes?: string[];
  /** Story 32, set by mergeRenewals: how many times it was renewed. */
  renewals?: number;
  /** When it was first issued; unset while its first period isn't loaded. */
  firstIssued?: string;
}

// ---------------------------------------------------------------------------
// Parcel — used by the UI
// Matches the Build Data Schema exactly.
// ---------------------------------------------------------------------------
export interface Parcel {
  parcelId: string;
  bbl: string;
  /** Building Identification Number — DOB's per-building ID. Distinct
   *  from BBL, which is per-tax-lot. */
  bin: string;
  displayAddress: string;
  borough: string;
  nta: string;
  censusTract: string;
  communityBoard: string;
  councilDistrict: string;
  latitude: number;
  longitude: number;
  hasActivePermit: boolean;
  activePermits: Permit[];
  permitHistory: Permit[];
  /** Story 29: the projects behind the active permits, in display order. */
  projects?: Project[];
  /** Story 30: filings of the jobs with past permits and nothing active. */
  pastFilings?: JobFiling[];
  latestPermitSummary: string | null;
  /**
   * All unique "house_no street_name" combinations seen across permit rows
   * for this BBL. A single parcel can span multiple sub-addresses
   * (e.g. BBL 3029770001 = 140 STEWART AVENUE, 144 STEWART AVENUE, and
   * 528 MESEROLE STREET — three doors of the Brooklyn Mirage block).
   * Used by search matching to compare against any sub-address, not just
   * the representative `displayAddress`.
   */
  subAddresses: string[];
  /**
   * Story 25: one-line summary. Set by the server render (the nightly
   * summary) so the hydrated sheet shows the same text; otherwise the sheet
   * computes it from the permits with the same rules.
   */
  summary?: string | null;
  /** Day (YYYY-MM-DD, New York) the permits were last synced; unset when read live from DOB. */
  dataAsOf?: string;
  /**
   * True for a map point built from /api/parcels?bbox= (position, address,
   * active flag only; no permits). Load the full parcel with
   * loadParcelByBbl before showing it in the sheet.
   */
  summaryOnly?: boolean;
}

/** One map point per parcel, as returned by /api/parcels?bbox=. */
export interface ParcelPoint {
  bbl: string;
  house: string;
  street: string;
  borough: string;
  nta: string;
  lat: number;
  lng: number;
  /** Active permits at this BBL. */
  active: number;
  /** Every distinct "house_no street_name" filed at this BBL. */
  addrs: string[];
}

// ---------------------------------------------------------------------------
// RawPermitRow — shape of the rows returned by the NYC Open Data API
// (dataset rbx6-tga4).  Field names use the API's snake_case convention.
// ---------------------------------------------------------------------------
export interface RawPermitRow {
  borough: string;
  community_board: string;
  council_district: string;
  census_tract: string;
  nta: string;
  bin: string;
  bbl: string;
  house_no: string;
  street_name: string;
  job_filing_number: string;
  job_doc_number: string;
  tracking_number: string;
  sequence_number: string;
  work_permit?: string;
  work_permit_type: string;
  permit_status: string;
  filing_reason: string;
  work_type: string;
  work_on_floor: string;
  job_description: string;
  estimated_job_cost: string;
  /** The contractor's company; empty on rows from before the sync that stores it. */
  applicant_business_name?: string;
  /** DOB's own name for the cost, on rows read live. */
  estimated_job_costs?: string;
  approved_date: string;
  issued_date: string;
  expired_date: string;
  latitude: string;
  longitude: string;
  /** When our table loaded the row; unset on rows read live from DOB. */
  synced_at?: string;
  /** Story 29: the job's filing, on its first permit row (lib/jobFilings.ts). */
  job_filing?: JobFiling;
  // Additional fields may exist; we only declare the ones we use.
  [key: string]: string | JobFiling | undefined;
}

// ---------------------------------------------------------------------------
// Job filings and projects (story 29)
// ---------------------------------------------------------------------------

/** One DOB NOW job (w9ak-ipjd): its initial filing, as stored in job_filings. */
export interface JobFiling {
  /** Base number, without the filing suffix: "Q01275800". */
  job_number: string;
  filing_status: string | null;
  job_type: string | null;
  building_type: string | null;
  existing_stories: string | null;
  proposed_stories: string | null;
  proposed_height: string | null;
  existing_units: string | null;
  proposed_units: string | null;
  floor_area: string | null;
  job_description: string | null;
  filing_date: string | null;
  approved_date: string | null;
  /** Earliest across all of the job's filings, not only the initial one. */
  first_permit_date: string | null;
  signoff_date: string | null;
  /**
   * What the job costs, from its filings (jobCost in lib/jobFilings.ts); null
   * when DOB has no usable amount. Unset on rows from before the first sync
   * that stores it.
   */
  cost?: string | null;
}

export type ProjectKind = 'new_building' | 'new_building_existing' | 'alteration' | 'demolition';

/** What a project card shows, already in plain words. */
export interface Project {
  jobNumber: string;
  /** DOB's job type, for analytics. */
  jobType: string;
  kind: ProjectKind;
  title: string;
  /**
   * Its active permits are only for a sidewalk shed, a construction fence or
   * a scaffold. Those projects go last.
   */
  siteOnly: boolean;
  /** "27 stories", "285 ft", "560 apartments", "497,823 sq ft". */
  facts: string[];
  description: string;
  /** Key and value: ["Approved", "Jul 2026"], ["Status", "Permits active"]. */
  stage: Array<[string, string]>;
  /** Whole dollars; 0 when DOB has none. */
  cost: number;
  /** Day the initial filing was signed off, or '': shown on its permits. */
  signedOff: string;
  /** A new building's size (story 39). null: the filing doesn't say; units can be 0. */
  building?: { stories: number | null; units: number | null; family: boolean; garage: boolean };
  /** For the page description: "27-story new building with 560 apartments." */
  sentence: string;
  filedDate: string;
}

// ---------------------------------------------------------------------------
// Search suggestion from Mapbox Geocoding API
// ---------------------------------------------------------------------------
export interface SearchSuggestion {
  id: string;
  /** The lot it opens. */
  bbl: string;
  /** "31-48 Crescent St, Astoria, Queens". */
  placeName: string;
  text: string;
  center: [number, number]; // [lng, lat]
}
