import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { eventFromTally, signatureOk } from './tallyResearch';

const hidden = (label: string, value: string | null) => ({ label, type: 'HIDDEN_FIELDS', value });
const payload = (formId: string, fields: unknown[]) => ({
  eventType: 'FORM_RESPONSE',
  createdAt: '2026-12-16T02:00:00Z',
  data: { formId, submissionId: 'sub1', createdAt: '2026-12-16T02:00:00Z', fields: [{ label: 'Email', type: 'INPUT_EMAIL', value: 'a@b.co' }, ...fields] },
});

describe('research form webhook (story 12)', () => {
  it('City Permits submission joins the visit and carries the parcel', () => {
    const ev = eventFromTally(payload('2jBP1j', [hidden('src', 'citypermits'), hidden('bbl', '1011110001'), hidden('ph_id', 'abc')]));
    expect(ev?.event).toBe('research_invite_submitted');
    expect(ev?.distinct_id).toBe('abc');
    expect(ev?.properties).toMatchObject({ product: 'citypermits', app: 'city-permits', bbl: '1011110001', joined_visit: true });
  });

  it('City Budget submission carries the category', () => {
    const ev = eventFromTally(payload('aOedKv', [hidden('src', 'citybudget'), hidden('category', 'Education')]));
    expect(ev?.properties).toMatchObject({ product: 'citybudget', app: 'city-budget', category: 'Education', bbl: null, joined_visit: false });
    expect(ev?.distinct_id).toBe('tally_sub1');
  });

  it('own devices are skipped', () => {
    expect(eventFromTally(payload('2jBP1j', [hidden('internal', '1')]))).toBeNull();
  });

  it('other forms and events are skipped', () => {
    expect(eventFromTally(payload('5Xb406', []))).toBeNull();
    expect(eventFromTally({ eventType: 'OTHER', data: {} })).toBeNull();
  });

  it('accepts either signing secret and rejects anything else', () => {
    const body = '{"x":1}';
    const sig = (s: string) => createHmac('sha256', s).update(body).digest('base64');
    expect(signatureOk(body, sig('cb'), ['cp', 'cb'])).toBe(true);
    expect(signatureOk(body, sig('cp'), ['cp', undefined])).toBe(true);
    expect(signatureOk(body, sig('other'), ['cp', 'cb'])).toBe(false);
    expect(signatureOk(body, null, ['cp'])).toBe(false);
    expect(signatureOk(body, sig('cp'), [undefined, undefined])).toBe(false);
  });
});
