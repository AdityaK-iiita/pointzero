import React from 'react';

export type JiraWorkflowCategory = 'TODO' | 'IN_PROGRESS' | 'DONE';

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

const AVATAR_PALETTE = [
  { bg: '#0C66E4', fg: '#FFFFFF' },
  { bg: '#1F845A', fg: '#FFFFFF' },
  { bg: '#6E5DC6', fg: '#FFFFFF' },
  { bg: '#AE4787', fg: '#FFFFFF' },
  { bg: '#227D9B', fg: '#FFFFFF' },
  { bg: '#B65C02', fg: '#FFFFFF' },
];

export function getInitials(name: string): string {
  const clean = name.replace(/\(.*?\)/g, '').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const UserAvatarChip: React.FC<{
  name: string;
  roleLabel?: string;
  size?: 'sm' | 'md';
}> = ({ name, roleLabel, size = 'sm' }) => {
  const color = AVATAR_PALETTE[hashString(name) % AVATAR_PALETTE.length];
  const initials = getInitials(name);

  return (
    <span className={`pz-avatar-chip size-${size}`}>
      <span
        className="pz-avatar-circle"
        style={{ backgroundColor: color.bg, color: color.fg }}
        aria-hidden="true"
      >
        {initials}
      </span>
      <span className="pz-avatar-text">
        <span className="pz-avatar-name">{name}</span>
        {roleLabel && <span className="pz-avatar-role">{roleLabel}</span>}
      </span>
    </span>
  );
};

export const JiraProjectBadge: React.FC<{ projectKey: string; label?: string }> = ({
  projectKey,
  label,
}) => (
  <span className="pz-jira-project-badge" title={`Jira Project ${projectKey}`}>
    <span className="pz-jira-proj-icon" aria-hidden="true">
      {projectKey.slice(0, 2).toUpperCase()}
    </span>
    <span>{projectKey}</span>
    {label && <span className="pz-jira-proj-sub">· {label}</span>}
  </span>
);

export const JiraStatusLozenge: React.FC<{ status: string }> = ({ status }) => {
  const norm = status.toUpperCase();
  const tone =
    norm === 'DONE' || norm === 'COMPLETED'
      ? 'done'
      : norm === 'IN PROGRESS' || norm === 'IN_PROGRESS'
        ? 'inprogress'
        : 'todo';
  const label =
    tone === 'done' ? 'DONE' : tone === 'inprogress' ? 'IN PROGRESS' : 'TO DO';

  return (
    <span className={`pz-jira-lozenge tone-${tone}`} title={`Jira Workflow Status: ${label}`}>
      {label}
    </span>
  );
};

export const JiraIssueChip: React.FC<{
  issueKey: string;
  summary?: string;
  jiraStatus?: string;
  onClick?: () => void;
  onInspectContext?: () => void;
  compact?: boolean;
}> = ({
  issueKey,
  summary,
  jiraStatus,
  onClick,
  onInspectContext,
  compact = false,
}) => {
  return (
    <span className={`pz-jira-issue-chip ${compact ? 'is-compact' : ''}`}>
      <button
        type="button"
        className="pz-jira-issue-link"
        onClick={onClick}
        title={summary ? `${issueKey}: ${summary}` : `Open ${issueKey} in Jira`}
      >
        <span className="pz-jira-issue-type-box" aria-hidden="true" />
        <span className="pz-jira-issue-key">{issueKey}</span>
      </button>
      {summary && !compact && <span className="pz-jira-issue-summary">{summary}</span>}
      {jiraStatus && <JiraStatusLozenge status={jiraStatus} />}
      {onInspectContext && (
        <button
          type="button"
          className="pz-jira-inspect-btn"
          onClick={onInspectContext}
          title={`Inspect PointZero context for ${issueKey}`}
        >
          P0
        </button>
      )}
    </span>
  );
};

export const JiraBreadcrumbs: React.FC<{
  items: Array<{ label: string; onClick?: () => void }>;
}> = ({ items }) => (
  <nav className="pz-breadcrumbs" aria-label="Breadcrumb">
    {items.map((item, idx) => {
      const isLast = idx === items.length - 1;
      return (
        <React.Fragment key={`${item.label}-${idx}`}>
          {idx > 0 && <span className="pz-bc-sep">/</span>}
          {item.onClick && !isLast ? (
            <button type="button" className="pz-bc-link" onClick={item.onClick}>
              {item.label}
            </button>
          ) : (
            <span className={isLast ? 'pz-bc-current' : 'pz-bc-text'}>{item.label}</span>
          )}
        </React.Fragment>
      );
    })}
  </nav>
);
