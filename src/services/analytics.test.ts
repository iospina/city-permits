// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Own devices are excluded: with the ?internal=1 opt-out, PostHog is never
// initialised, so report_cta_shown / report_cta_clicked (and every other
// event) are never sent.
// ---------------------------------------------------------------------------

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const capture = vi.fn();
const init = vi.fn((_key: string, opts: { loaded?: () => void }) => opts.loaded?.());
vi.mock('posthog-js', () => ({ default: { capture, init } }));

async function freshAnalytics() {
  vi.resetModules();
  return import('./analytics');
}

beforeEach(() => {
  capture.mockClear();
  init.mockClear();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.stubEnv('VITE_POSTHOG_KEY', 'phc_test');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('report CTA events and the ?internal=1 opt-out', () => {
  it('a normal visitor sends report_cta_shown and report_cta_clicked', async () => {
    const { initAnalytics, track, AnalyticsEvents } = await freshAnalytics();
    initAnalytics();
    track(AnalyticsEvents.REPORT_CTA_SHOWN, { bbl: '3030410025' });
    track(AnalyticsEvents.REPORT_CTA_CLICKED, { bbl: '3030410025' });
    expect(capture.mock.calls.map(([name]) => name)).toEqual([
      'report_cta_shown',
      'report_cta_clicked',
    ]);
  });

  it('?internal=1 records nothing, on that visit and later visits', async () => {
    window.history.replaceState(null, '', '/parcel/3030410025?internal=1');
    let mod = await freshAnalytics();
    mod.initAnalytics();
    mod.track(mod.AnalyticsEvents.REPORT_CTA_SHOWN, { bbl: '3030410025' });
    mod.track(mod.AnalyticsEvents.REPORT_CTA_CLICKED, { bbl: '3030410025' });
    expect(init).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();

    // Later visit without the parameter: the opt-out is remembered.
    window.history.replaceState(null, '', '/parcel/3030410025');
    mod = await freshAnalytics();
    mod.initAnalytics();
    mod.track(mod.AnalyticsEvents.REPORT_CTA_CLICKED, { bbl: '3030410025' });
    expect(capture).not.toHaveBeenCalled();
  });
});
