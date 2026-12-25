// ---------------------------------------------------------------------------
// PermitHistorySection.tsx
// Projects with nothing active (story 30), as the same cards as What's Being
// Built Here, all closed. Past permits of projects that still have active
// ones are inside those projects' cards, not here. Closed content stays in
// the markup, hidden, so the server HTML has it.
// ---------------------------------------------------------------------------

import { useState, type ReactNode } from 'react';
import type { PastGroup } from '../services/projects';
import ProjectCard from './ProjectCard';
import { track, AnalyticsEvents } from '../services/analytics';

interface PermitHistorySectionProps {
  groups: PastGroup[];
  parcelId: string;
  /** The parcel has nothing active: history is the whole story (story 17), so
   *  it's open on first render and its details are in the server HTML. */
  pastOnly?: boolean;
  /** See ProjectCard. */
  onProjectExpand?: (jobNumber: string) => void;
  afterProject?: (jobNumber: string) => ReactNode;
}

export default function PermitHistorySection({
  groups,
  parcelId,
  pastOnly = false,
  onProjectExpand,
  afterProject,
}: PermitHistorySectionProps) {
  const [expanded, setExpanded] = useState(pastOnly);
  const hasProjects = groups.some((g) => g.project);

  const toggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) {
      track(AnalyticsEvents.PERMIT_HISTORY_EXPANDED, { parcelId });
    }
  };

  return (
    <div className="cp-section">
      <h2>
        <button className="cp-section-header" onClick={toggle} aria-expanded={expanded}>
          <span className="cp-section-title">Permit History</span>
          <span
            className="material-symbols-outlined cp-chevron"
            aria-hidden="true"
            style={{ transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)' }}
          >
            expand_more
          </span>
        </button>
      </h2>

      <div className="cp-section-body cp-section-animate" hidden={!expanded}>
        {groups.map(({ project, permits }) => (
          <ProjectCard
            key={project?.jobNumber ?? 'other'}
            bbl={parcelId}
            group={{ project, permits: [] }}
            past={permits}
            hasProjects={hasProjects}
            detailsInHtml={pastOnly}
            onProjectExpand={onProjectExpand}
            afterProject={afterProject}
          />
        ))}
      </div>
    </div>
  );
}
