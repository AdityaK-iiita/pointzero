import React from 'react';
import {
  GlobalDestination,
  JiraProjectSummary,
} from '../../types';
import { PointZeroLogo } from './PointZeroLogo';

interface Props {
  activeDestination: GlobalDestination;
  inControlRoom: boolean;
  inWizard: boolean;
  forgeAvailable: boolean;
  actorAccountId: string | null;
  isVerifiedApprover: boolean | null;
  approverCount: number | null;
  projects: JiraProjectSummary[];
  selectedProject: string;
  onSelectProject: (key: string) => void;
  onSelectDestination: (dest: GlobalDestination) => void;
  onStartCreateWizard: () => void;
}

const DESTINATIONS: Array<{ id: GlobalDestination; label: string }> = [
  { id: 'COMMAND_CENTER', label: 'Command Center' },
  { id: 'OPERATIONS', label: 'Operations' },
  { id: 'INTELLIGENCE', label: 'Intelligence' },
  { id: 'ADMINISTRATION', label: 'Administration' },
];

export const GlobalNav: React.FC<Props> = ({
  activeDestination,
  inControlRoom,
  inWizard,
  forgeAvailable,
  actorAccountId,
  isVerifiedApprover,
  approverCount,
  projects,
  selectedProject,
  onSelectProject,
  onSelectDestination,
  onStartCreateWizard,
}) => {
  const roleLabel =
    isVerifiedApprover === true
      ? 'Approver'
      : approverCount === 0
        ? 'Setup Approver'
        : isVerifiedApprover === false
          ? 'Team Member'
          : 'Checking…';

  const pillToneClass =
    isVerifiedApprover === true
      ? 'is-approver'
      : approverCount === 0
        ? 'is-setup'
        : 'is-member';

  return (
    <header className="pz-jira-appbar">
      <div className="pz-jira-appbar-left">
        <button
          type="button"
          className="pz-jira-brand"
          onClick={() => onSelectDestination('COMMAND_CENTER')}
          aria-label="PointZero Command Center"
        >
          <PointZeroLogo variant="light" size="sm" />
        </button>

        <nav className="pz-jira-tabs" aria-label="PointZero Destinations">
          {DESTINATIONS.map((d) => {
            const isActive = !inControlRoom && !inWizard && activeDestination === d.id;
            return (
              <button
                key={d.id}
                type="button"
                className={`pz-jira-tab ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectDestination(d.id)}
              >
                {d.label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pz-jira-appbar-actions">
        {projects.length > 0 && (
          <div className="pz-jira-control-pill" title="Active Jira Project">
            <span className="pz-jira-pill-lbl">Project</span>
            <select
              aria-label="Jira Project"
              className="pz-jira-inline-select"
              value={selectedProject}
              onChange={(e) => onSelectProject(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.key}>
                  {p.key} — {p.name}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="button"
          className="pz-btn pz-btn-primary pz-btn-sm"
          style={{ whiteSpace: 'nowrap' }}
          disabled={!forgeAvailable}
          onClick={onStartCreateWizard}
        >
          + Create Operation
        </button>
      </div>

      <div className="pz-jira-appbar-corner">
        {forgeAvailable ? (
          <button
            type="button"
            className={`pz-approver-pill ${pillToneClass}`}
            onClick={() => onSelectDestination('ADMINISTRATION')}
            title={
              actorAccountId
                ? `Signed in as Jira user (${actorAccountId}). Click to manage Operational Approvers.`
                : 'Click to manage Operational Approvers'
            }
          >
            <svg
              className="pz-approver-icon"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {isVerifiedApprover === true ? (
                <>
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="m9 12 2 2 4-4" />
                </>
              ) : approverCount === 0 ? (
                <>
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                  <path d="M12 8v4" />
                  <path d="M12 16h.01" />
                </>
              ) : (
                <>
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </>
              )}
            </svg>
            <span>{roleLabel}</span>
          </button>
        ) : (
          <div
            className="pz-approver-pill is-member"
            title="Open PointZero inside Atlassian Jira to connect live data"
          >
            <span className="pz-approver-dot" aria-hidden="true" />
            <span>Jira Host Required</span>
          </div>
        )}
      </div>
    </header>
  );
};
