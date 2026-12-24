// ---------------------------------------------------------------------------
// ProjectCard.tsx (story 29)
// What a job is building and where it stands, from its DOB filing, holding
// that job's active permits. After Ignacio's work breakdown structure at
// Avvir: each level sits inside its parent, one tone apart. The project's
// text comes ready-made from services/projects.ts.
//
// With no project it holds the permits whose filing isn't in DOB's data:
// "Other Permits", or "Active Permits" when the parcel has no projects.
//
// Story 30: past permits go after the active ones, in one closed line. In
// Permit History the same card holds a finished project, with only past ones.
// Closed content stays in the markup, hidden, so the server HTML has it.
//
// Every card reads the same way: the icon, title and description are the
// project's, always in view, and permits are always cards inside it, even
// when there is one. Active and past permits each open from their own heading,
// both closed at first; the project itself doesn't open or close. A heading
// with one permit opens it whole: only cards you choose from have a chevron.
// ---------------------------------------------------------------------------

import { Fragment, useState, type ReactNode } from 'react';
import type { Permit, Project } from '../types';
import { cardDescription, permitSignOff, type PermitGroup } from '../services/projects';
import { track, AnalyticsEvents } from '../services/analytics';
import { ChevronButton, NestedPermitCard, trackPermitOpened } from './PermitCard';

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
function Items({ items, last }: { items: string[]; last?: ReactNode }) {
  return (
    <>
      {items.map((item, i) => (
        <Fragment key={item}>
          {i > 0 && ' '}
          <span className="cp-project-item">
            {item}
            {(i < items.length - 1 || last) && ' ·'}
          </span>
        </Fragment>
      ))}
      {last && (
        <>
          {items.length > 0 && ' '}
          <span className="cp-project-item">{last}</span>
        </>
      )}
    </>
  );
}

/** "1 active permit", "9 active permits". */
export function permitCount(n: number): string {
  return `${n.toLocaleString('en-US')} active ${n === 1 ? 'permit' : 'permits'}`;
}

/**
 * The headings inside a card: "3 Active Permits", "1 Past Permit". Only the
 * count: a permit's dates are in its own card.
 */
function heading(n: number, kind: 'Active' | 'Past'): string {
  return `${n.toLocaleString('en-US')} ${kind} ${n === 1 ? 'Permit' : 'Permits'}`;
}

/** A project's title as its card's heading: "Sidewalk Shed and Scaffold". */
function headingCase(title: string): string {
  return title.replace(/[A-Za-z]+/g, (w, i: number) =>
    i > 0 && /^(a|an|and|of)$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1),
  );
}

/** A list was tapped open; when it holds one permit, so was the permit. */
function trackList(event: string, bbl: string, project: Project | null, permits: Permit[]): void {
  const counted = event === AnalyticsEvents.PAST_PERMITS_EXPANDED ? 'past_count' : 'active_count';
  track(event, { bbl, job_type: project?.jobType ?? null, [counted]: permits.length });
  if (permits.length === 1) trackPermitOpened(permits[0], bbl, 'heading');
}

function PastList({
  bbl,
  permits,
  project,
  description,
  detailsInHtml,
}: {
  bbl: string;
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
          bbl={bbl}
          only={permits.length === 1}
          projectTitle={project?.title}
          projectDescription={description}
          signedOff={permitSignOff(p, project?.signedOff ?? '')}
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
  const label = heading(permits.length, 'Past');
  const toggle = () => {
    setOpen(!open);
    if (!open) trackList(AnalyticsEvents.PAST_PERMITS_EXPANDED, bbl, project, permits);
  };
  return (
    <div className="cp-past">
      <div className="cp-permits-header cp-card-toggle">
        <p className="cp-project-count cp-past-title">
          <strong>{label}</strong>
        </p>
        <ChevronButton open={open} label={`${open ? 'Hide' : 'Show'} ${label} for ${headingCase(project.title)}`} onClick={toggle} />
      </div>
      <div className="cp-past-list" hidden={!open}>
        <PastList bbl={bbl} permits={permits} project={project} description={description} />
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
  /** The project's permits were tapped open. */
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
  onProjectExpand,
  afterProject,
  onPermitExpand,
  afterPermit,
}: ProjectCardProps) {
  const [open, setOpen] = useState(false);
  const finished = permits.length === 0;
  const title = project ? headingCase(project.title) : hasProjects || finished ? 'Other Permits' : 'Active Permits';
  const description = project ? cardDescription(project, [...permits.map((p) => p.permit), ...past]) : '';
  const count = finished ? heading(past.length, 'Past') : heading(permits.length, 'Active');
  const only = permits.length === 1;
  const toggle = () => {
    setOpen(!open);
    if (open) return;
    if (finished) trackList(AnalyticsEvents.PAST_PERMITS_EXPANDED, bbl, project, past);
    else trackList(AnalyticsEvents.ACTIVE_PERMITS_EXPANDED, bbl, project, permits.map((p) => p.permit));
    if (project) onProjectExpand?.(project.jobNumber);
    else if (only) onPermitExpand?.(permits[0].index);
  };

  return (
    <div className="cp-project-card">
      <div className={`cp-project-header${!project && hasProjects ? ' cp-project-header--no-icon' : ''}`}>
        {project && <ProjectIcon project={project} />}
        <div className="cp-project-text">
          <h3 className="cp-project-title">{title}</h3>
          {!project && (
            <p className="cp-project-description">Their project filing isn't in DOB's public data.</p>
          )}
          {project && (project.facts.length > 0 || project.cost > 0) && (
            <p className="cp-project-facts">
              <Items
                items={project.facts}
                last={
                  project.cost > 0 && (
                    <>
                      <span className="cp-project-cost">${project.cost.toLocaleString('en-US')}</span> estimated cost
                    </>
                  )
                }
              />
            </p>
          )}
          {description && <p className="cp-project-description">{description}</p>}
          {project && project.stage.length > 0 && (
            <p className="cp-project-stage">
              <Items items={project.stage} />
            </p>
          )}
        </div>
      </div>

      {/* Heads the list of permits and opens it, lined up with their cards and
          with the past permits' heading. */}
      <div className="cp-permits-header cp-card-toggle">
        <p className="cp-project-count">
          <strong>{count}</strong>
        </p>
        <ChevronButton open={open} label={`${open ? 'Hide' : 'Show'} ${count} for ${title}`} onClick={toggle} />
      </div>

      <div className="cp-project-body" hidden={!open}>
        {permits.map(({ permit, index }) => (
          <Fragment key={`${permit.trackingNumber}-${index}`}>
            <NestedPermitCard
              permit={permit}
              bbl={bbl}
              projectTitle={project?.title}
              projectDescription={description}
              only={only}
              onExpand={() => onPermitExpand?.(index)}
            />
            {afterPermit?.(index)}
          </Fragment>
        ))}
        {!finished && project && afterProject?.(project.jobNumber)}
        {finished && (
          <PastList bbl={bbl} permits={past} project={project} description={description} detailsInHtml={detailsInHtml} />
        )}
        {finished && project && afterProject?.(project.jobNumber)}
      </div>
      {!finished && project && past.length > 0 && (
        <PastPermits bbl={bbl} project={project} description={description} permits={past} />
      )}
    </div>
  );
}
