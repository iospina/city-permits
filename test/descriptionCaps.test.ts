// Stray capitals in ALL CAPS job descriptions: short words read as words,
// acronyms stay. Real DOB descriptions.
import { describe, expect, it } from 'vitest';
import { cleanJobDescription } from '../src/utils/formatters';

describe('short words in ALL CAPS descriptions', () => {
  it.each([
    ['CONSTRUCT A TWO-FAMILY RESIDENCE WITH ACCESSORY OFF-STREET PARKING FOR TWO CARS.',
      'Construct a two-family residence with accessory off-street parking for two cars.'],
    ['FILE A FOUNDATION APPLICATION IN CONJUNCTION WITH NB # Q01275800-I1',
      'File a foundation application in conjunction with NB # Q01275800-I1'],
    ['CHAIN LINK FENCE SHALL COMPLY WITH CHAPTER 33 OF THE 2022 NYC BUILDING CODE.',
      'Chain link fence shall comply with chapter 33 of the 2022 NYC building code.'],
    ['NEW YORK CITY FIRE DEPARTMENT', 'New York city fire department'],
  ])('%s', (raw, clean) => {
    expect(cleanJobDescription(raw)).toBe(clean);
  });

  it('acronyms keep their capitals', () => {
    const t = cleanJobDescription('HVAC AND MEP WORK PER DOB, FDNY, HPD, LPC. SOE, RTU, VRF, PV, FISP, TPPN, ADA AND LED.');
    for (const a of ['HVAC', 'MEP', 'DOB', 'FDNY', 'HPD', 'LPC', 'SOE', 'RTU', 'VRF', 'PV', 'FISP', 'TPPN', 'ADA', 'LED']) {
      expect(t).toContain(a);
    }
  });

  it('mixed-case descriptions are left as filed', () => {
    expect(cleanJobDescription('Install TWO units OFF the roof')).toBe('Install TWO units OFF the roof');
  });
});
