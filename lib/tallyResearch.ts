// ---------------------------------------------------------------------------
// tallyResearch.ts
// Story 12: turns a Tally submission of a research form into one
// research_invite_submitted PostHog event.
//
// Forms: 2jBP1j (City Permits) and aOedKv (City Budget). Each form has its
// own Tally webhook, so each has its own signing secret; a request is valid
// when it matches either one. The apps pass hidden fields: src (citypermits |
// citybudget), bbl or category, ph_id (the visitor's PostHog id, so the
// submission joins their visit) and internal (our own devices, skipped).
// ---------------------------------------------------------------------------

import { createHmac, timingSafeEqual } from 'node:crypto';

export const RESEARCH_FORMS: Record<string, string> = {
  '2jBP1j': 'citypermits',
  aOedKv: 'citybudget',
};

export function signatureOk(
  rawBody: string,
  signature: string | null | undefined,
  secrets: Array<string | undefined>,
): boolean {
  if (!signature) return false;
  const given = Buffer.from(String(signature));
  return secrets.some((secret) => {
    if (!secret) return false;
    const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('base64'));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

interface TallyField {
  label?: string;
  type?: string;
  value?: unknown;
}

export interface ResearchEvent {
  event: 'research_invite_submitted';
  distinct_id: string;
  timestamp?: string;
  properties: Record<string, unknown>;
}

/** The PostHog event for a submission, or null when nothing is recorded. */
export function eventFromTally(payload: any): ResearchEvent | null {
  if (!payload || payload.eventType !== 'FORM_RESPONSE' || !payload.data) return null;
  const data = payload.data;
  const formProduct = RESEARCH_FORMS[data.formId];
  if (!formProduct) return null;

  const hidden: Record<string, string> = {};
  for (const f of (data.fields || []) as TallyField[]) {
    if (f.type === 'HIDDEN_FIELDS' && f.label && typeof f.value === 'string') {
      hidden[f.label] = f.value;
    }
  }
  if (hidden.internal === '1') return null;

  const bbl = /^[1-5]\d{9}$/.test(hidden.bbl || '') ? hidden.bbl : null;
  const submissionId = data.submissionId || data.responseId || null;
  return {
    event: 'research_invite_submitted',
    distinct_id: hidden.ph_id || `tally_${submissionId}`,
    timestamp: data.createdAt || payload.createdAt,
    properties: {
      app: formProduct === 'citypermits' ? 'city-permits' : 'city-budget',
      product: formProduct,
      src: hidden.src || null,
      bbl,
      category: hidden.category || null,
      joined_visit: !!hidden.ph_id,
      tally_form_id: data.formId,
      tally_submission_id: submissionId,
      $process_person_profile: false,
    },
  };
}
