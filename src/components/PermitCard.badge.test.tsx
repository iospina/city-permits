// @vitest-environment jsdom
// Story 14: Permit History cards say why a permit isn't active.

import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import PermitCard from './PermitCard';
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

describe('Permit card tags (story 14)', () => {
  it('active permits keep the Active tag', () => {
    render(<PermitCard permit={{ ...base, isActive: true }} />);
    expect(badge()!.textContent).toBe('Active');
    expect(badge()!.className).toBe('cp-permit-badge');
  });

  it('an expired Permit Issued permit says Expired', () => {
    render(<PermitCard permit={base} />);
    expect(badge()!.textContent).toBe('Expired');
    expect(badge()!.classList.contains('cp-permit-badge--inactive')).toBe(true);
  });

  it('other inactive permits show their DOB status', () => {
    render(<PermitCard permit={{ ...base, permitStatus: 'Signed-off' }} />);
    expect(badge()!.textContent).toBe('Signed-off');
  });
});
