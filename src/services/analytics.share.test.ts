// @vitest-environment jsdom
// ---------------------------------------------------------------------------
// Story 11: own devices are excluded. With the ?internal=1 opt-out, PostHog
// is never initialised, so share_clicked and share_link_copied are not sent.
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

describe('share events and the ?internal=1 opt-out', () => {
  it('a normal visitor sends share_clicked and share_link_copied', async () => {
    const { initAnalytics, track, AnalyticsEvents } = await freshAnalytics();
    initAnalytics();
    track(AnalyticsEvents.SHARE_CLICKED, { bbl: '3010180080' });
    track(AnalyticsEvents.SHARE_LINK_COPIED, { bbl: '3010180080' });
    expect(capture.mock.calls.map(([name]) => name)).toEqual([
      'share_clicked',
      'share_link_copied',
    ]);
  });

  it('?internal=1 records neither event', async () => {
    window.history.replaceState(null, '', '/parcel/3010180080?internal=1');
    const mod = await freshAnalytics();
    mod.initAnalytics();
    mod.track(mod.AnalyticsEvents.SHARE_CLICKED, { bbl: '3010180080' });
    mod.track(mod.AnalyticsEvents.SHARE_LINK_COPIED, { bbl: '3010180080' });
    expect(init).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });
});
