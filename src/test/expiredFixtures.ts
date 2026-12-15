// Story 17 fixtures: DOB NOW rows for 140 Stewart Ave (3029770001), all
// expired or signed off, in DOB's order (issued_date DESC), as the live
// fallback returns them.
import type { RawPermitRow } from '../types';

function row(over: Partial<Record<string, string>>): RawPermitRow {
  return {
    borough: 'BROOKLYN',
    bbl: '3029770001',
    bin: '3071234',
    house_no: '140',
    street_name: 'STEWART AVENUE',
    nta: 'East Williamsburg',
    community_board: '301',
    council_district: '34',
    census_tract: '453',
    job_filing_number: 'B00000001-I1',
    work_permit: 'B00000001-I1-GC',
    tracking_number: 'T1',
    sequence_number: '1',
    permit_status: 'Permit Issued',
    filing_reason: 'Initial Permit',
    work_type: 'General Construction',
    job_description: 'Interior alterations.',
    issued_date: '2024-05-01T00:00:00.000',
    expired_date: '2025-05-01T00:00:00.000',
    latitude: '40.7106',
    longitude: '-73.9286',
    ...over,
  } as unknown as RawPermitRow;
}

export const EXPIRED_ONLY_ROWS: RawPermitRow[] = [
  row({ work_permit: 'B3-I1-PL', tracking_number: 'T3', work_type: 'Plumbing', issued_date: '2025-03-10T00:00:00.000', expired_date: '2026-03-10T00:00:00.000' }),
  row({ work_permit: 'B2-I1-SG', tracking_number: 'T2', work_type: 'Sign', permit_status: 'Signed-off', issued_date: '2024-09-02T00:00:00.000', expired_date: '2025-09-02T00:00:00.000' }),
  row({ work_permit: 'B1-I1-GC', tracking_number: 'T1', work_type: 'General Construction', issued_date: '2023-01-15T00:00:00.000', expired_date: '2024-01-15T00:00:00.000' }),
];
