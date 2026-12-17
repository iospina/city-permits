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

const row = (label: string) =>
  [...document.querySelectorAll('.cp-permit-field')].find(
    (f) => f.querySelector('.cp-permit-label')?.textContent === label,
  )!;

describe('Permit status in the Work Status row (stories 14, 20, 21)', () => {
  it('active permits: plain "Permit Issued", no tag, no Expired tag', () => {
    render(<PermitCard permit={{ ...base, isActive: true }} />);
    expect(badge()).toBeNull();
    expect(row('Work Status').querySelector('.cp-permit-value')!.textContent).toBe('Permit Issued');
    expect(document.querySelector('.cp-permit-expired-tag')).toBeNull();
  });

  it('expired: plain "Permit Issued", and a yellow Expired tag with a clock after the date', () => {
    render(<PermitCard permit={base} />);
    expect(row('Work Status').querySelector('.cp-permit-badge')).toBeNull();
    expect(row('Work Status').querySelector('.cp-permit-value')!.textContent).toBe('Permit Issued');
    const tag = row('Expires').querySelector('.cp-permit-badge')!;
    expect(tag.textContent).toBe('scheduleExpired'); // icon ligature + label
    expect(tag.classList.contains('cp-permit-badge--expired')).toBe(true);
    expect(tag.querySelector('.cp-permit-badge-icon')!.getAttribute('aria-hidden')).toBe('true');
    expect(row('Expires').querySelector('.cp-permit-value')!.textContent).toBe('Dec 14, 2026scheduleExpired');
  });

  it('signed-off: green tag with a check, no Expired note', () => {
    render(<PermitCard permit={{ ...base, permitStatus: 'Signed-off' }} />);
    const tag = row('Work Status').querySelector('.cp-permit-badge')!;
    expect(tag.textContent).toBe('check_circleSigned-off');
    expect(tag.classList.contains('cp-permit-badge--signed-off')).toBe(true);
    expect(document.querySelector('.cp-permit-expired-tag')).toBeNull();
  });

  it('no tag next to the title', () => {
    render(<PermitCard permit={base} />);
    expect(document.querySelector('.cp-permit-title .cp-permit-badge')).toBeNull();
  });
});
