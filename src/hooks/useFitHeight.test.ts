import { describe, expect, it } from 'vitest';
import { fitHeight } from './useFitHeight';

describe('desktop panel height (story 24)', () => {
  it('fits short content', () => {
    expect(fitHeight(300.4, 2, 900)).toBe(303);
  });
  it('stops at the window minus the 16px margins', () => {
    expect(fitHeight(2000, 2, 900)).toBe(868);
  });
});
