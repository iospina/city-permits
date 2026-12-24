// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 20: chevron to expand permit cards; status tags only where they add
// information.
// ---------------------------------------------------------------------------

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/analytics', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/analytics')>();
  return { ...real, track: vi.fn(), initAnalytics: vi.fn() };
});

import { NestedPermitCard } from './PermitCard';
import { track, AnalyticsEvents } from '../services/analytics';
import type { Permit } from '../types';

const base = {
  workPermit: 'B01345542-I1-FO',
  trackingNumber: 'T-123',
  jobFilingNumber: 'B01345542-I1',
  sequenceNumber: 2,
  permitStatus: 'Permit Issued',
  workPermitText: '',
  filingReason: 'Initial Permit',
  workType: 'Foundation',
  workLocation: 'Entire building',
  jobDescription: 'New foundation.',
  estimatedJobCost: 50000,
  approvedDate: '2026-11-01T00:00:00.000',
  issuedDate: '2026-11-02T00:00:00.000',
  expiredDate: '2027-11-02T00:00:00.000',
  isActive: true,
  contractor: 'PJP & SONS LLC*',
  renewals: 2,
  firstIssued: '2024-11-02T00:00:00.000',
} as unknown as Permit;
const expired = { ...base, workType: 'Sprinklers', isActive: false, expiredDate: '2026-01-02T00:00:00.000' } as Permit;

const labels = () => [...document.querySelectorAll('.cp-permit-label')].map((l) => l.textContent);
const chevron = () => document.querySelector('.cp-permit-chevron') as HTMLButtonElement;
const expandedCalls = () => vi.mocked(track).mock.calls.filter(([n]) => n === AnalyticsEvents.PERMIT_DETAILS_EXPANDED);

beforeEach(() => vi.mocked(track).mockClear());
afterEach(cleanup);

describe('Permit card header (story 20)', () => {
  it('active cards show no status tag', () => {
    render(<NestedPermitCard permit={base} bbl="1" />);
    expect(document.querySelector('.cp-permit-badge')).toBeNull();
    expect(screen.queryByText('Active')).toBeNull();
  });

  it('the title row holds only the title and the chevron (story 21)', () => {
    render(<NestedPermitCard permit={expired} bbl="1" />);
    const title = document.querySelector('.cp-permit-title')!;
    expect(title.querySelector('.cp-permit-category')!.textContent).toBe('Sprinklers');
    expect(title.querySelector('.cp-permit-badge')).toBeNull();
    const header = document.querySelector('.cp-permit-header')!;
    expect(header.lastElementChild).toBe(chevron());
  });

  it('no Expand Details link; the chevron is the only toggle', () => {
    render(<NestedPermitCard permit={base} bbl="1" />);
    expect(screen.queryByText(/Expand Details|Collapse Details/)).toBeNull();
    expect(document.querySelectorAll('button[aria-expanded]')).toHaveLength(1);
  });

  it('expands to only what belongs to the permit, in order (story 32), chevron rotating', () => {
    render(<NestedPermitCard permit={base} bbl="1" />);
    const icon = () => chevron().querySelector('span') as HTMLElement;
    expect(screen.queryByText('Contractor')).toBeNull();
    expect(icon().style.transform).toBe('rotate(0deg)');

    fireEvent.click(chevron());
    expect(labels()).toEqual(['Work Status', 'Issued', 'Expires', 'First Issued', 'Renewed', 'Contractor', 'Work Permit']);
    expect(document.querySelector('.cp-permit-nested-body')!.textContent).toContain('PJP & Sons LLC');
    expect(chevron().getAttribute('aria-expanded')).toBe('true');
    expect(icon().style.transform).toBe('rotate(180deg)');

    fireEvent.click(chevron());
    expect(screen.queryByText('Contractor')).toBeNull();
    expect(chevron().getAttribute('aria-expanded')).toBe('false');
    expect(icon().style.transform).toBe('rotate(0deg)');
  });

  it('never renewed: no First Issued or Renewed; renewed with its start not loaded: only Renewed', () => {
    render(<NestedPermitCard permit={{ ...base, renewals: 0, contractor: '' }} bbl="1" only />);
    expect(labels()).toEqual(['Work Status', 'Issued', 'Expires', 'Work Permit']);
    cleanup();
    render(<NestedPermitCard permit={{ ...base, renewals: 1, firstIssued: undefined }} bbl="1" only />);
    expect(labels()).toEqual(['Work Status', 'Issued', 'Expires', 'Renewed', 'Contractor', 'Work Permit']);
    expect(screen.getByText('1 time')).toBeTruthy();
  });

  it('permit_details_expanded fires once per expand', () => {
    const onExpand = vi.fn();
    render(<NestedPermitCard permit={base} bbl="1" onExpand={onExpand} />);
    fireEvent.click(chevron());
    expect(expandedCalls()).toEqual([[AnalyticsEvents.PERMIT_DETAILS_EXPANDED, {
      trackingNumber: 'T-123', bbl: '1', permit_state: 'active', opened_from: 'card',
    }]]);
    expect(onExpand).toHaveBeenCalledTimes(1);
    fireEvent.click(chevron()); // collapse: no event
    expect(expandedCalls()).toHaveLength(1);
  });

  it('is a native, labelled, focusable button (Enter and Space toggle it natively)', () => {
    render(<NestedPermitCard permit={base} bbl="1" />);
    const btn = screen.getByRole('button', { name: 'Show details for Foundation permit' });
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('type')).toBe('button');
    btn.focus();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: 'Hide details for Foundation permit' }).getAttribute('aria-expanded')).toBe('true');
  });
});
