// ---------------------------------------------------------------------------
// ProjectCard.tsx (story 29)
// What a job is building and where it stands, from its DOB filing. Sits above
// that job's permits in What's Being Built Here. Text comes ready-made from
// services/projects.ts.
// ---------------------------------------------------------------------------

import type { Project, ProjectKind } from '../types';

const ICON: Record<ProjectKind, string> = {
  new_building: 'apartment',
  new_building_existing: 'apartment',
  alteration: 'construction',
  demolition: 'domain_disabled',
};

export default function ProjectCard({ project }: { project: Project }) {
  const { kind, title, facts, description, stage } = project;
  return (
    <div className="cp-project-card">
      <span className="material-symbols-outlined cp-project-icon" aria-hidden="true">
        {ICON[kind]}
      </span>
      <div className="cp-project-text">
        <h3 className="cp-project-title">{title}</h3>
        {facts.length > 0 && <p className="cp-project-facts">{facts.join(' · ')}</p>}
        {description && <p className="cp-project-description">{description}</p>}
        {stage.length > 0 && <p className="cp-project-stage">{stage.join(' · ')}</p>}
      </div>
    </div>
  );
}
