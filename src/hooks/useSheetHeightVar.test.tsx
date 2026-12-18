// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSheetHeightVar } from './useSheetHeightVar';

function App({ open, h }: { open: boolean; h: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useSheetHeightVar(ref, open ? 'saved' : null);
  return (
    <div ref={ref} data-testid="app">
      {open && <div className="cp-sheet" ref={(el) => el && Object.defineProperty(el, 'offsetHeight', { value: h, configurable: true })} />}
    </div>
  );
}

afterEach(cleanup);

describe('credit line follows the open sheet (mobile)', () => {
  it('sets --cp-sheet-h to the sheet height, and clears it when the sheet closes', () => {
    const { getByTestId, rerender } = render(<App open h={229} />);
    expect(getByTestId('app').style.getPropertyValue('--cp-sheet-h')).toBe('229px');
    rerender(<App open={false} h={229} />);
    expect(getByTestId('app').style.getPropertyValue('--cp-sheet-h')).toBe('');
  });
});
