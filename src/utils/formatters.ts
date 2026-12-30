// ---------------------------------------------------------------------------
// formatters.ts
// Shared text formatters for the parcel detail view AND the server-side
// share-card path. Pure TypeScript, no React or DOM dependencies, no
// Node-only imports — safe to call from React components, Vercel
// serverless handlers, and the Edge runtime alike.
//
// Scope:
//   1. formatStreetAddress — Title Case + end-of-token street-suffix
//      abbreviations. Applied to displayed street addresses everywhere
//      EXCEPT curated friendly-name overrides from venueAliases.
//   2. formatBorough — Title Case for a single borough token.
//   3. cleanJobDescription — strips the "PLEASE ASSIGN TO HUB CDU…"
//      DOB internal routing prefix, then sentence-cases descriptions
//      that arrived in ALL CAPS while preserving short ALL-CAPS tokens
//      as acronyms and lowercasing common English short words via a
//      stoplist.
//   4. resolveWorkPermitSuffix — maps a work_permit code's trailing
//      2-3 char suffix to a plain-English label, resolving compound
//      suffixes against work_type. Drives the info-icon tooltip in
//      the expanded permit card.
//
// All functions are pure and idempotent for already-clean inputs.
//
// History:
//   May 12-13 2026 — initial sprint (items 1-4).
//   May 14    2026 — follow-up: stoplist added to cleanJobDescription;
//                    module made callable from api/render-parcel.ts and
//                    api/og/[bbl].tsx so share cards and tab titles
//                    render the same Title Case + suffix treatment as
//                    the in-app H1.
//   May 14    2026 — follow-up: numbered-street ordinalization step
//                    inserted between Title Case and suffix abbreviation
//                    inside formatStreetAddress. Renders "6 AVENUE" as
//                    "6th Ave", "42 STREET" as "42nd St", etc.
// ---------------------------------------------------------------------------

// ---- Title Case ------------------------------------------------------------

/**
 * Title-case `s`: capitalize the first alphabetic character that follows a
 * word separator (whitespace, hyphen, or slash) or the start of the string,
 * and lowercase everything else.
 *
 * Why separator-based and not \b-based: ordinal markers like "23rd" sit at
 * a \b boundary (digit→letter) and a naive Title Case would render them
 * "23Rd". Restricting capitalization to whitespace/hyphen/slash separators
 * keeps ordinals intact while still handling "park slope-gowanus" →
 * "Park Slope-Gowanus" correctly.
 *
 * Examples:
 *   "BROOKLYN"             → "Brooklyn"
 *   "112 WHITE STREET"     → "112 White Street"
 *   "East Williamsburg"    → "East Williamsburg"
 *   "PARK SLOPE-GOWANUS"   → "Park Slope-Gowanus"
 *   "112 EAST 23RD STREET" → "112 East 23rd Street"
 */
export function toTitleCase(s: string): string {
  if (!s) return s;
  return s
    .toLowerCase()
    .replace(/(^|[\s\-/(\[])([a-z])/g, (_match, sep: string, letter: string) =>
      sep + letter.toUpperCase(),
    );
}

// ---- Street suffix abbreviations -------------------------------------------

/**
 * End-of-token street name component abbreviations.
 * Each entry maps the lower-cased full token to its abbreviated form. The
 * abbreviation pass runs AFTER Title Case, so abbreviations are written in
 * their final cased form.
 */
const STREET_SUFFIX_MAP: Readonly<Record<string, string>> = {
  street: 'St',
  avenue: 'Ave',
  boulevard: 'Blvd',
  place: 'Pl',
  road: 'Rd',
  drive: 'Dr',
  court: 'Ct',
  lane: 'Ln',
  square: 'Sq',
  parkway: 'Pkwy',
  highway: 'Hwy',
  terrace: 'Ter',
  saint: 'St',
};

/**
 * Abbreviate the last street-type word in `s`, and any "Saint". "End-of-token" means whitespace-delimited; substrings of
 * larger words (e.g. "Streetside") are untouched.
 *
 * The Saint↔St edge case from the brief: a street literally named "Saint
 * Marks Avenue" becomes "St Marks Ave" because both "Saint" and "Avenue"
 * are standalone tokens that match the map.
 */
export function applyStreetSuffixes(s: string): string {
  if (!s) return s;
  const parts = s.split(/(\s+)/); // keep whitespace as separate array items
  // Only the last one is the street's type; before it, it's the name
  // ("Court Street" is "Court St", story 39). Saint always abbreviates.
  const last = parts.map((tok) => STREET_TYPE_WORDS.has(tok.toLowerCase())).lastIndexOf(true);
  return parts
    .map((tok, i) => {
      const lower = tok.toLowerCase();
      return i === last || lower === 'saint' ? STREET_SUFFIX_MAP[lower] ?? tok : tok;
    })
    .join('');
}

// ---- Numbered-street ordinalization ----------------------------------------

/**
 * Street-type words that mark the position where the preceding integer should
 * be ordinalized. Same set as STREET_SUFFIX_MAP (excluding "saint"), but kept
 * as its own structure so the two passes stay independent.
 *
 * Comparison is done on the lower-cased token, so the input being Title Cased
 * vs uppercase doesn't matter at this point.
 */
const STREET_TYPE_WORDS: ReadonlySet<string> = new Set([
  'street', 'avenue', 'place', 'road', 'drive', 'boulevard',
  'court', 'lane', 'square', 'parkway', 'highway', 'terrace',
]);

/**
 * Return the correct English ordinal suffix ("st" / "nd" / "rd" / "th") for
 * a positive integer, following the irregular-teens rule:
 *   - 11, 12, 13 (and any number ending in 11/12/13 like 111, 212, 313) → "th"
 *   - otherwise, look at the last digit: 1 → "st", 2 → "nd", 3 → "rd", else "th"
 */
function ordinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (n % 10) {
    case 1: return 'st';
    case 2: return 'nd';
    case 3: return 'rd';
    default: return 'th';
  }
}

/**
 * Append the appropriate English ordinal suffix to a bare integer token in
 * the street_name portion of `s`, when that integer is immediately followed
 * by a recognized street-type word.
 *
 * Invariants:
 *   - House number is never ordinalized. The first non-whitespace token in
 *     the input is treated as house_no (when 3+ tokens are present) and is
 *     skipped entirely. This protects "1 Avenue A" — house 1 on Avenue A —
 *     from being mangled into "1st Avenue A".
 *   - Already-ordinalized tokens are skipped (the pure-integer regex
 *     ^\d+$ won't match "23rd", "6TH", etc.).
 *   - Named streets containing numbers ("Route 9A", "Avenue C") are not
 *     ordinalized because either the token isn't a pure integer or the
 *     immediately-following token isn't a street-type word.
 *
 * Position rule:
 *   - 2 tokens: input is street_name only (no house_no). Candidate is at
 *     position 0.
 *   - 3+ tokens: input starts with house_no at position 0; skip it and
 *     scan positions 1..n-2 for the first integer that is immediately
 *     followed by a street-type word. This handles directional-prefixed
 *     numbered streets ("100 West 111 Street" → "100 West 111th Street")
 *     while still protecting the leading house number.
 *   - <2 tokens: nothing to do.
 *
 * At most one ordinal is applied per call — the first matching integer
 * wins. The street-type word must be the IMMEDIATE next token, so buried
 * integers in longer named streets stay untouched.
 *
 * Examples (after Title Case):
 *   "800 6 Avenue"         → "800 6th Avenue"
 *   "100 42 Street"        → "100 42nd Street"
 *   "100 103 Street"       → "100 103rd Street"
 *   "100 111 Street"       → "100 111th Street"   (irregular teens)
 *   "100 West 111 Street"  → "100 West 111th Street"
 *   "200 East 42 Street"   → "200 East 42nd Street"
 *   "1 Avenue A"           → unchanged             (house_no skipped; Avenue
 *                                                   not preceded by an int
 *                                                   anywhere downstream)
 *   "100 Stewart Avenue"   → unchanged             ("Stewart" not an integer)
 *   "100 23rd Street"      → unchanged             ("23rd" not pure integer)
 */
export function applyOrdinalSuffix(s: string): string {
  if (!s) return s;

  const parts = s.split(/(\s+)/); // preserves separators as array items
  const nonWsIdx: number[] = [];
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].length > 0 && !/^\s+$/.test(parts[i])) nonWsIdx.push(i);
  }

  if (nonWsIdx.length < 2) return s;

  // 2 tokens → street_name only, start scanning at position 0.
  // 3+ tokens → first token is house_no, start scanning at position 1.
  const startPos = nonWsIdx.length === 2 ? 0 : 1;

  for (let i = startPos; i < nonWsIdx.length - 1; i++) {
    const candidate = parts[nonWsIdx[i]];
    const typeWord = parts[nonWsIdx[i + 1]];

    if (!/^\d+$/.test(candidate)) continue;
    if (!STREET_TYPE_WORDS.has(typeWord.toLowerCase())) continue;

    const n = parseInt(candidate, 10);
    if (!Number.isFinite(n) || n <= 0) continue;

    parts[nonWsIdx[i]] = candidate + ordinalSuffix(n);
    break; // only ordinalize the first matching pair
  }

  return parts.join('');
}

/**
 * Render a street address for display: Title Case + ordinal suffix on
 * numbered streets + abbreviated street-type words.
 *
 * Order of operations matters: Title Case first (so the ordinalization
 * pass can recognize street-type words by their canonical casing), then
 * ordinalization (which still operates on the un-abbreviated form so
 * "Avenue" / "Street" match the lookup set), then abbreviation (which
 * collapses to "Ave" / "St").
 *
 * Examples:
 *   "112 WHITE STREET"      → "112 White St"
 *   "595 Dean Street"       → "595 Dean St"
 *   "104 CARLTON AVENUE"    → "104 Carlton Ave"
 *   "SAINT MARKS AVENUE"    → "St Marks Ave"
 *   "800 6 AVENUE"          → "800 6th Ave"
 *   "100 42 STREET"         → "100 42nd St"
 *   "1 103 STREET"          → "1 103rd St"
 *   "100 11 AVENUE"         → "100 11th Ave"
 *   "100 WEST 111 STREET"   → "100 West 111th St"
 *   "200 EAST 42 STREET"    → "200 East 42nd St"
 */
export function formatStreetAddress(s: string): string {
  // DOB pads some street names ("WEST   66 STREET"): one space between words.
  return applyStreetSuffixes(applyOrdinalSuffix(toTitleCase(s.replace(/\s+/g, ' ').trim())));
}

/**
 * Render a borough name for display: Title Case.
 *
 * Examples:
 *   "BROOKLYN"  → "Brooklyn"
 *   "Brooklyn"  → "Brooklyn"
 *   "MANHATTAN" → "Manhattan"
 */
export function formatBorough(s: string): string {
  return toTitleCase(s);
}

// ---- Job description cleanup ----------------------------------------------

/**
 * Matches the DOB internal routing prefix that occasionally leads filer
 * descriptions. The example pattern from Brooklyn Mirage:
 *   "PLEASE ASSIGN TO HUB CDU PER CONSULTATION ON 2/18/26."
 * Per the brief, minor variations on the date and trailing whitespace are
 * anticipated, so the regex consumes any non-period characters after the
 * "HUB CDU" anchor up to (and including) the next period.
 */
const HUB_CDU_PREFIX = /^PLEASE\s+ASSIGN\s+TO\s+HUB\s+CDU[^.]*\.\s*/i;

/**
 * Common English short words that the 2-4 char ALL-CAPS preservation rule
 * would otherwise leave uppercase. These get lowercased during the ALL-CAPS
 * → sentence-case conversion, after the preservation pass, so descriptions
 * read smoothly instead of jagged. Genuine 2-4 char acronyms (NYC, DOB, AV,
 * GPS, RRH, MEP, HVAC, USB, LED) are not on this list and remain uppercase.
 *
 * Match is exact, case-insensitive at the lookup point (we upper-case the
 * input token before consulting the set).
 */
const SHORT_WORD_STOPLIST: ReadonlySet<string> = new Set([
  // 1-letter
  'A',
  // 2-letter
  'AN', 'AS', 'AT', 'BY', 'IN', 'NO', 'OF', 'ON', 'OR', 'TO',
  // 3-letter
  'AND', 'FOR', 'JOB', 'NEW', 'PER', 'THE', 'USE',
  // 4-letter
  'CODE', 'DUTY', 'FEET', 'FROM', 'INTO', 'LBS',
  'LIVE', 'LOAD', 'OVER', 'ROOF', 'SHED', 'THIS',
  'WITH', 'WORK',
  // 5-letter
  'UNDER',
]);

/**
 * More 2-4 letter words that filers' own mixed-case descriptions write in
 * lowercase: "TWO-family", "OFF-street", "FILE a foundation", "chain LINK
 * fence" (December 2026). Drawn from all ~581,000 DOB NOW job descriptions:
 * words that sentence-case filers write in lowercase more often than not,
 * then read by hand to drop acronyms, brands and names. Anything not listed
 * keeps its capitals, so an acronym is never lost.
 */
const COMMON_SHORT_WORDS: ReadonlySet<string> = new Set(
  `
  BE DO FT GO IF IS SO SQ UP WE ADD AGE AIR ALL ANY APT ARE ART AVE BAR BAY
  BED BIG BOX BUS BUT CAB CAN CAP CAR CUP CUT DAY DIG DOG DRY DUE EAT END
  ETC EXT EYE FAN FEE FEW FIR FIT FIX FLR GAS GET GUT GYM HAS HER HOT HOW
  ICE ITS KEY KIT LAV LAW LAY LEG LIT LOT LOW MAX MEN MIX MOP NET NON NOR
  NOT OFF OIL OLD ONE OUR OUT OWN PAD PET PIN PIT POT RED RIG ROW RUN SEE
  SET SIT SIX SKY SPA SUB SUN TAP TAX TEN TIE TON TOO TOP TUB TWO VAN VIA
  WAS WAY WET YOU ABLE ACRE ALSO ANEW APTS AREA ARTS AUTO AWAY BACK BALL
  BAND BANK BARS BASE BATH BAYS BEAM BEDS BEEN BEER BELT BEST BIKE BINS BLDG
  BLUE BOAT BODY BOLT BOND BOOK BOOM BOTH BOWL BSMT BULK BURN CAFE CAGE CALL
  CAPS CARD CARE CARS CART CASE CAST CELL CLAD CLAY CLUB COAT COIL COLD COME
  COOK COOL COPY CORE COST COVE CURB CURE CUTS DATA DATE DAYS DEAD DECK DEEP
  DELI DEMO DESK DIRT DISH DOCK DOCS DOES DOME DONE DOOR DOWN DRIP DROP DRUG
  DUAL DUCT EACH EAST EASY EDGE ENDS EXAM EXIT FACE FAIR FALL FANS FAST FEED
  FEES FILE FILL FILM FINE FINS FIRE FIVE FLAG FLAT FLEX FLOW FLRS FLUE FOAM
  FOOD FOOT FORM FOUR FREE FUEL FULL FUME GAME GATE GEAR GOOD GRAB GRID HAIR
  HALF HALL HALO HAND HANG HARD HAVE HEAD HEAT HELD HELP HERE HIGH HILL HOLD
  HOLE HOME HOOD HOOK HOSE HOST HOUR HUNG INCH INCL IRON ITEM JOBS JOIN JUST
  KEEP KIDS KIND LABS LAND LANE LAST LATH LAVS LAWN LAWS LEAD LEAF LEAK LEFT
  LESS LIEU LIFE LIFT LIKE LINE LINK LIST LOCK LOFT LOGO LONG LOOP LOTS MADE
  MAIL MAIN MAKE MARK MASS MAST MEAN MEAT MEET MENU MESH MEZZ MILL MIND MINI
  MISC MOLD MORE MOST MOVE MUST NAIL NAME NEAR NECK NEED NEXT NINE NONE NOTE
  OFFS ONCE ONLY ONTO OPEN OUTS OVEN PACE PADS PAGE PAID PANE PANS PARK PART
  PASS PAST PATH PIER PILE PINS PIPE PITS PLAN PLAY PLOT PLUG PLUS POLE POOL
  PORT POST POUR PREP PULL PUMP PUSH RACK RAIL RAIN RAKE RAMP RATE READ REAL
  REAR REDO RENO RENT REST RING RISE ROAD ROCK ROLL ROOM ROOT ROPE RUST SAFE
  SALE SAME SAND SCAN SEAL SEAT SELF SEMI SETS SHOE SHOP SHOW SHUT SIDE SIGN
  SILL SINK SITE SIZE SKID SLAB SLAT SLIP SLOP SNOW SOFT SOIL SOLE SOME SPOT
  STAY STEP STOP STUD SUBS SUCH SUMP TAKE TALL TANK TEAM TEMP TENT TERM TEST
  THAN THAT THEM THEN THEY THRU TIED TIES TILE TIME TIRE TONS TOOK TOOL TOPS
  TOWN TRAP TRAY TREE TRIM TUBE TUBS TURF TURN TWIN TYPE UNIT UPON USED USER
  USES VARY VENT VIEW WALK WALL WARM WASH WEEK WELL WERE WEST WHEN WIDE WILL
  WIND WINE WING WIRE WOOD WORD WRAP YARD YEAR YOGA YOUR ZERO ZONE CITY IT FL STY FAM
  LAB GYP APPL ELEV BLVD CONC PROP
  `.trim().split(/\s+/),
);

/** Proper names that need a capital and would otherwise read "new YORK". */
const SHORT_PROPER_NAMES: Readonly<Record<string, string>> = {
  YORK: 'York',
  JUNE: 'June',
  JULY: 'July',
};

/**
 * Apply the two mechanical transformations the brief calls for to a raw
 * `job_description` string:
 *
 *   1. Strip the DOB "PLEASE ASSIGN TO HUB CDU…" routing prefix if present.
 *   2. If the remaining text contains NO lowercase letter (i.e. the filer
 *      wrote in ALL CAPS), convert to sentence case. Per-token rules:
 *        a. If the token is in SHORT_WORD_STOPLIST or COMMON_SHORT_WORDS →
 *           lowercase it.
 *        b. Else if the token is 2-4 chars all caps → preserve uppercase
 *           (likely acronym).
 *        c. Else → lowercase.
 *   3. Capitalize the first alphabetic character of the string and of each
 *      subsequent sentence (after . ! or ?). Runs last so a stoplist word
 *      landing at a sentence start (e.g. "Of the three…") still ends up
 *      properly capitalized.
 *
 * If any lowercase letter is present in the post-strip text, step 2 is
 * skipped — already-clean descriptions pass through with only the prefix
 * strip + step 3 applied.
 *
 * Known limitation: 5+ char proper-noun acronyms not in the implicit
 * preserve set (e.g. "VERIZON") get lowercased. If that surfaces as a
 * problem in launch content, add an explicit acronym extend-list rather
 * than weakening the conversion rule.
 */
export function cleanJobDescription(input: string): string {
  if (!input) return input;

  // 1. Strip the DOB routing prefix.
  let result = input.replace(HUB_CDU_PREFIX, '');

  // 2. ALL CAPS → mixed-case conversion. Only runs when no lowercase letter
  //    is present (i.e. the filer wrote in shouting caps); mixed-case source
  //    is treated as already-clean and the conversion is skipped.
  if (!/[a-z]/.test(result)) {
    result = result.replace(/\b[A-Z]+\b/g, (match) => {
      if (SHORT_WORD_STOPLIST.has(match) || COMMON_SHORT_WORDS.has(match)) return match.toLowerCase();
      if (match in SHORT_PROPER_NAMES) return SHORT_PROPER_NAMES[match];
      if (match.length >= 2 && match.length <= 4) return match;
      return match.toLowerCase();
    });
    result = result.replace(/\bnew York\b/g, 'New York');
  }

  // 3. Always capitalize the first alphabetic character of the string and
  //    of each subsequent sentence (after . ! or ?). Turns a stoplist word
  //    at sentence-start back into a capital ("Of the three…") and handles
  //    the "phase 2" → "Phase 2" case for already-clean descriptions.
  result = result.replace(
    /(^|[.!?]\s+)([a-z])/g,
    (_, prefix: string, letter: string) => prefix + letter.toUpperCase(),
  );

  return result;
}

// ---- Work-permit suffix glossary -------------------------------------------

/**
 * Plain-English labels for the DOB work_permit trailing suffix codes.
 * These are the 9 suffixes confirmed by the May 2026 audit; -CX and -EW
 * are deliberately omitted so the UI shows no info icon for unresolved
 * codes (silence is better than admitting the gap).
 */
const WORK_PERMIT_SUFFIX_GLOSSARY: Readonly<Record<string, string>> = {
  ST: 'Structural',
  GC: 'General Construction',
  PMM: 'Protection and Mechanical Methods',
  FN: 'Construction Fence',
  PL: 'Plumbing',
  AN: 'Antenna',
  SH: 'Sidewalk Shed',
  SP: 'Sprinklers',
  MS: 'Mechanical Systems',
};

export interface WorkPermitSuffixResolution {
  /** The matched suffix code, e.g. "PMM". */
  suffix: string;
  /** The plain-English label, e.g. "Protection and Mechanical Methods". */
  label: string;
}

/**
 * Parse the suffix codes from a DOB work_permit identifier (everything
 * after the first two dash-separated segments) and resolve them against
 * the glossary.
 *
 * Resolution strategy:
 *   - Single resolvable suffix → return it.
 *   - Compound suffix (e.g. "GC-CX", "EW-SP") → if multiple codes in the
 *     suffix are in the glossary, prefer the one whose label matches the
 *     row's `workType`; otherwise return the first glossary hit.
 *   - No resolvable suffix → return null. The caller should suppress the
 *     info icon in that case.
 *
 * Examples:
 *   ("B01345542-I1-PMM",     "Protection and Mechanical Methods") → PMM
 *   ("B01106091-S1-GC-CX",   "General Construction")              → GC
 *   ("B12345678-S1-EW-SP",   "Sprinklers")                        → SP
 *   ("B99999999-S1-CX",      "Curb Cut")                          → null
 *   ("B99999999-S1-EW",      "Earthwork")                         → null
 */
export function resolveWorkPermitSuffix(
  workPermit: string,
  workType: string,
): WorkPermitSuffixResolution | null {
  if (!workPermit) return null;

  const parts = workPermit.split('-');
  if (parts.length < 3) return null;

  const candidates = parts
    .slice(2)
    .map((p) => p.trim().toUpperCase())
    .filter((p) => p in WORK_PERMIT_SUFFIX_GLOSSARY)
    .map<WorkPermitSuffixResolution>((suffix) => ({
      suffix,
      label: WORK_PERMIT_SUFFIX_GLOSSARY[suffix],
    }));

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Compound — disambiguate against work_type.
  const wt = (workType || '').toLowerCase().trim();
  const byWorkType = candidates.find((c) => c.label.toLowerCase() === wt);
  return byWorkType ?? candidates[0];
}

/**
 * Tooltip copy for a resolved suffix. Matches the brief's exact pattern.
 */
export function formatSuffixTooltip(r: WorkPermitSuffixResolution): string {
  return `The "-${r.suffix}" suffix indicates a ${r.label} permit.`;
}

// ---- Contractor names -------------------------------------------------------

/** Kept as DOB writes them: legal forms, numerals and initials. */
const COMPANY_CAPS = new Set(['LLC', 'LLP', 'LP', 'PC', 'PLLC', 'NY', 'NYC', 'NJ', 'USA', 'US', 'II', 'III', 'IV', 'HVAC']);
const COMPANY_WORDS: Readonly<Record<string, string>> = { AND: 'and', OF: 'of', THE: 'the' };

/**
 * A contractor's company, ready to read: "GREEN ENERGY MKT LLC" -> "Green
 * Energy MKT LLC". Short words with no vowels are initials or DOB's own
 * abbreviations (PJP, PLBG). DOB cuts names at about 25 characters and ends
 * some with an asterisk.
 */
export function formatCompany(raw: string | undefined): string {
  const name = (raw ?? '').replace(/\*+$/, '').replace(/\s+/g, ' ').trim();
  return name.replace(/[A-Za-z][A-Za-z']*/g, (word, i: number) => {
    const upper = word.toUpperCase();
    if (i > 0 && COMPANY_WORDS[upper]) return COMPANY_WORDS[upper];
    if (COMPANY_CAPS.has(upper) || (upper.length <= 4 && !/[AEIOUY]/.test(upper))) return upper;
    return upper.charAt(0) + word.slice(1).toLowerCase();
  });
}
