// @vitest-environment jsdom
// Story 14: Permit History cards say why a permit isn't active.

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PermitCard, { NestedPermitCard } from './PermitCard';
import type { Permit } from '../types';

const base: Permit = {
  workPermit: 'M00000000-I1-SP',
  trackingNumber: '',
  jobFilingNumber: 'M00000000-I1',
  sequenceNumber: 1,
  permitStatus: 'Permit Issued',
  workPermitText: '',
  filingReason: 'Renewal Permit Without Changes',
  workType: 'Sprinklers',
  workLocation: '',
  jobDescription: '',
  estimatedJobCost: null,
  approvedDate: '',
  issuedDate: '2026-05-13T00:00:00.000',
  expiredDate: '2026-12-14T00:00:00.000',
  isActive: false,
} as unknown as Permit;

const badge = () => document.querySelector('.cp-permit-badge');

afterEach(cleanup);

const row = (label: string) =>
  [...document.querySelectorAll('.cp-permit-field')].find(
    (f) => f.querySelector('.cp-permit-label')?.textContent === label,
  )!;

describe('Permit status in the Work Status row (stories 14, 20, 21)', () => {
  it('active permits: plain "Permit Issued", no tag, Expires', () => {
    render(<PermitCard permit={{ ...base, isActive: true }} />);
    expect(badge()).toBeNull();
    expect(row('Work Status').querySelector('.cp-permit-value')!.textContent).toBe('Permit Issued');
    expect(document.querySelector('.cp-permit-value--expired')).toBeNull();
  });

  it('expired: plain "Permit Issued", and the date in red, labelled Expired', () => {
    render(<PermitCard permit={base} />);
    expect(row('Work Status').querySelector('.cp-permit-badge')).toBeNull();
    expect(row('Work Status').querySelector('.cp-permit-value')!.textContent).toBe('Permit Issued');
    expect(row('Expires')).toBeUndefined();
    expect(row('Expired').querySelector('.cp-permit-value--expired')).not.toBeNull();
    expect(row('Expired').querySelector('.cp-permit-value')!.textContent).toBe('Dec 14, 2026');
    expect(badge()).toBeNull();
  });

  it('signed-off: green tag with a check, not marked Expired', () => {
    render(<PermitCard permit={{ ...base, permitStatus: 'Signed-off' }} />);
    const tag = row('Work Status').querySelector('.cp-permit-badge')!;
    expect(tag.textContent).toBe('check_circleSigned-off');
    expect(tag.classList.contains('cp-permit-badge--signed-off')).toBe(true);
    expect(document.querySelector('.cp-permit-value--expired')).toBeNull();
  });

  it('no tag next to the title', () => {
    render(<PermitCard permit={base} />);
    expect(document.querySelector('.cp-permit-title .cp-permit-badge')).toBeNull();
  });

  it('an estimated cost stands out; no cost stays plain', () => {
    render(<NestedPermitCard permit={{ ...base, isActive: true, estimatedJobCost: 250000 }} bbl="1" only />);
    expect(document.querySelector('.cp-permit-value--cost')!.textContent).toBe('$250,000');
    cleanup();
    render(<NestedPermitCard permit={{ ...base, isActive: true, estimatedJobCost: 0 }} bbl="1" only />);
    expect(row('Estimated Job Cost').querySelector('.cp-permit-value')!.textContent).toBe('—');
    expect(document.querySelector('.cp-permit-value--cost')).toBeNull();
  });
});
