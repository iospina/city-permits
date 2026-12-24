// ---------------------------------------------------------------------------
// ProjectCard.tsx (story 29)
// What a job is building and where it stands, from its DOB filing, holding
// that job's active permits. After Ignacio's work breakdown structure at
// Avvir: each level sits inside its parent, one tone apart. The project's
// text comes ready-made from services/projects.ts.
//
// With no project it holds the permits whose filing isn't in DOB's data:
// "Other permits", or "Active permits" when the parcel has no projects.
//
// Story 30: past permits go after the active ones, in one closed line. In
// Permit History the same card holds a finished project, with only past ones.
// Closed content stays in the markup, hidden, so the server HTML has it.
//
// Every card reads the same way: the icon, title and description are the
// project's, and permits are always cards inside it, even when there is one.
// ---------------------------------------------------------------------------

import { Fragment, useState, type ReactNode } from 'react';
import type { Permit, Project } from '../types';
import { cardDescription, pastDates, type PermitGroup } from '../services/projects';
import { track, AnalyticsEvents } from '../services/analytics';
import { ChevronButton, NestedPermitCard, expiresText } from './PermitCard';

/** Ignacio's icons, on Material's 24px grid (story 29). */
function WreckingBall() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        d="M6.5 12.5 16.5 3.2V10"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <circle cx="16.5" cy="14.5" r="5" />
      <path d="M2 12.5A1.5 1.5 0 0 1 3.5 11H7a2 2 0 0 1 2 2v4H2z" />
      <rect x="1.5" y="18.3" width="9.5" height="3.7" rx="1.85" />
    </svg>
  );
}

function SidewalkShed() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M2 3h20v6.5H2z" />
      <path d="M3 9h2.5v12.5H3zM18.5 9H21v12.5h-2.5z" />
      <path d="M4.5 10.2 19.5 20.3M19.5 10.2 4.5 20.3" stroke="currentColor" strokeWidth="2" fill="none" />
    </svg>
  );
}

const Symbol = ({ name }: { name: string }) => (
  <span className="material-symbols-outlined" aria-hidden="true">
    {name}
  </span>
);

function ProjectIcon({ project }: { project: Project }) {
  const [variant, icon] =
    project.kind === 'demolition'
      ? ['demolition', <WreckingBall />]
      : project.kind !== 'alteration'
        ? ['building', <Symbol name="apartment" />]
        : project.siteOnly
          ? ['site', <SidewalkShed />]
          : ['alteration', <Symbol name="handyman" />];
  return <span className={`cp-project-icon cp-project-icon--${variant}`}>{icon}</span>;
}

/** "a · b · c", breaking only between items, never inside "497,823 sq ft". */
function Items({ items, strongFirst = false }: { items: string[]; strongFirst?: boolean }) {
  return (
    <>
      {items.map((item, i) => (
        <Fragment key={item}>
          {i > 0 && ' '}
          <span className="cp-project-item">
            {strongFirst && i === 0 ? <strong>{item}</strong> : item}
            {i < items.length - 1 && ' ·'}
          </span>
        </Fragment>
      ))}
    </>
  );
}

/** "1 active permit", "9 active permits". */
export function permitCount(n: number): string {
  return `${n.toLocaleString('en-US')} active ${n === 1 ? 'permit' : 'permits'}`;
}

/** "1 past permit", "7 past permits". */
function pastCount(n: number): string {
  return `${n.toLocaleString('en-US')} past ${n === 1 ? 'permit' : 'permits'}`;
}

function trackPast(bbl: string, project: Project | null, count: number): void {
  track(AnalyticsEvents.PAST_PERMITS_EXPANDED, { bbl, job_type: project?.jobType ?? null, past_count: count });
}

function PastList({
  permits,
  project,
  description,
  detailsInHtml,
}: {
  permits: Permit[];
  project: Project | null;
  /** The one on the project's card. */
  description: string;
  detailsInHtml?: boolean;
}) {
  return (
    <>
      {permits.map((p, i) => (
        <NestedPermitCard
          key={`${p.trackingNumber}-${i}`}
          permit={p}
          projectTitle={project?.title}
          projectDescription={description}
          detailsInHtml={detailsInHtml}
        />
      ))}
    </>
  );
}

/** The closed line at the end of a project with active permits. */
function PastPermits({
  bbl,
  project,
  description,
  permits,
}: {
  bbl: string;
  project: Project;
  description: string;
  permits: Permit[];
}) {
  const [open, setOpen] = useState(false);
  const label = pastCount(permits.length);
  const toggle = () => {
    setOpen(!open);
    if (!open) trackPast(bbl, project, permits.length);
  };
  return (
    <div className="cp-past">
      <div className="cp-past-header cp-card-toggle">
        <span className="cp-past-title">{label}</span>
        <ChevronButton open={open} label={`${open ? 'Hide' : 'Show'} ${label} for ${project.title}`} onClick={toggle} />
      </div>
      <div className="cp-past-list" hidden={!open}>
        <PastList permits={permits} project={project} description={description} />
      </div>
    </div>
  );
}

interface ProjectCardProps {
  bbl: string;
  /** The project and its active permits; none for a finished project. */
  group: PermitGroup;
  /** Its past permits, newest first (story 30). */
  past?: Permit[];
  /** Keep closed past permits' details in the markup (past-only parcels). */
  detailsInHtml?: boolean;
  /** Whether the parcel has any project: names and aligns the "other" card. */
  hasProjects: boolean;
  defaultOpen: boolean;
  /** The project was tapped open. */
  onProjectExpand?: (jobNumber: string) => void;
  /** Content to put after its permits (the research invite). */
  afterProject?: (jobNumber: string) => ReactNode;
  /** A permit's details were opened. index: its place in the parcel. */
  onPermitExpand?: (index: number) => void;
  /** Content to put right after a permit (the research invite). */
  afterPermit?: (index: number) => ReactNode;
}

export default function ProjectCard({
  bbl,
  group: { project, permits },
  past = [],
  detailsInHtml,
  hasProjects,
  defaultOpen,
  onProjectExpand,
  afterProject,
  onPermitExpand,
  afterPermit,
}: ProjectCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const finished = permits.length === 0;
  const title = project?.title ?? (hasProjects || finished ? 'Other permits' : 'Active permits');
  const description = project ? cardDescription(project, [...permits.map((p) => p.permit), ...past]) : '';
  // Counted so a project's only active permit opens along with it.
  const [openings, setOpenings] = useState(0);
  const single = project && permits.length === 1 ? permits[0] : null;
  const singlePast = project && finished && past.length === 1 ? past[0] : null;
  const dates = single ? [expiresText(single.permit)].filter(Boolean) : singlePast ? pastDates(singlePast) : [];
  // Closed, it ends the project's summary. Open, it heads the list of permits,
  // lined up with the past permits' heading below it.
  const count = (
    <p className={`cp-project-count${open ? ' cp-project-count--heading' : ''}`}>
      <Items items={[finished ? pastCount(past.length) : permitCount(permits.length), ...dates]} strongFirst />
    </p>
  );

  const toggle = () => {
    setOpen(!open);
    if (open) return;
    if (finished) trackPast(bbl, project, past.length);
    setOpenings(openings + 1);
    if (!project) return;
    track(AnalyticsEvents.PROJECT_CARD_EXPANDED, {
      bbl,
      job_type: project.jobType,
      active_count: permits.length,
      permit_auto_opened: Boolean(single),
    });
    onProjectExpand?.(project.jobNumber);
  };

  return (
    <div className="cp-project-card">
      <div className={`cp-project-header cp-card-toggle${!project && hasProjects ? ' cp-project-header--no-icon' : ''}`}>
        {project && <ProjectIcon project={project} />}
        <div className="cp-project-text">
          <h3 className="cp-project-title">{title}</h3>
          {!project && (
            <p className="cp-project-description">Their project filing isn't in DOB's public data.</p>
          )}
          {project && project.facts.length > 0 && (
            <p className="cp-project-facts">
              <Items items={project.facts} />
            </p>
          )}
          {description && (
            // Two lines closed, whole when open.
            <p className={`cp-project-description${open ? '' : ' cp-project-description--cut'}`}>{description}</p>
          )}
          {project && project.stage.length > 0 && (
            <p className="cp-project-stage">
              <Items items={project.stage} />
            </p>
          )}
          {!open && count}
        </div>
        <button
          type="button"
          className="cp-permit-chevron"
          onClick={toggle}
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} permits for ${title}`}
        >
          <span
            className="material-symbols-outlined"
            aria-hidden="true"
            style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)' }}
          >
            expand_more
          </span>
        </button>
      </div>

      <div className="cp-project-body" hidden={!open}>
        {open && count}
        {permits.map(({ permit, index }) => (
          // The key reopens a project's only permit each time the project opens.
          <Fragment key={`${permit.trackingNumber}-${index}${single ? `-${openings}` : ''}`}>
            <NestedPermitCard
              permit={permit}
              projectTitle={project?.title}
              projectDescription={description}
              only={Boolean(single)}
              onExpand={() => onPermitExpand?.(index)}
            />
            {afterPermit?.(index)}
          </Fragment>
        ))}
        {!finished && project && afterProject?.(project.jobNumber)}
        {finished ? (
          <PastList permits={past} project={project} description={description} detailsInHtml={detailsInHtml} />
        ) : (
          project && past.length > 0 && <PastPermits bbl={bbl} project={project} description={description} permits={past} />
        )}
        {finished && project && afterProject?.(project.jobNumber)}
      </div>
    </div>
  );
}
