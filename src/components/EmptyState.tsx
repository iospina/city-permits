// ---------------------------------------------------------------------------
// EmptyState.tsx
// Shown inside "What's Being Built Here" when a parcel has no permits at all.
// With only past permits, the sheet starts with them instead (story 31).
// Figma: plain text only — no icon.
// ---------------------------------------------------------------------------

import { useEffect } from 'react';
import { track, AnalyticsEvents } from '../services/analytics';

interface EmptyStateProps {
  parcelId: string;
}

export default function EmptyState({ parcelId }: EmptyStateProps) {
  useEffect(() => {
    track(AnalyticsEvents.EMPTY_STATE_VIEWED, { parcelId });
  }, [parcelId]);

  return (
    <div className="cp-empty-state">
      <p className="cp-empty-text">
        No active construction permits at this address
      </p>
    </div>
  );
}
