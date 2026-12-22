import React, { useMemo, useState } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  HealthSeverity,
  JiraProjectSummary,
  OperationLifecycle,
  OperationRecord,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import {
  JiraBreadcrumbs,
  JiraIssueChip,
  JiraProjectBadge,
  UserAvatarChip,
} from '../shell/JiraPrimitives';
import {
  HealthBadge,
  LifecycleBadge,
} from '../shell/StatusBadge';

interface Props {
  operations: OperationRecord[];
  forgeAvailable: boolean;
  projects: JiraProjectSummary[];
  selectedProject: string;
  loading: boolean;
  errorMsg: string | null;
  busyAction: string | null;
  onSelectProject: (key: string) => void;
  onOpenOperation: (operationId: string) => void;
  onOpenIssueInJira: (issueKey: string) => void;
  onInspectIssueContext: (operationId: string, issueKey: string) => void;
  onStartCreateWizard: () => void;
  onLoadOperationById: (operationId: string) => Promise<void>;
  onSeedDemoPlan?: () => void;
  onSeedFlagshipScenario?: () => void;
  onRefreshLive: () => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

type SortKey = 'updatedAt' | 'code' | 'lifecycle' | 'health';

export const OperationsListView: React.FC<Props> = ({
  operations,
  forgeAvailable,
  projects,
  selectedProject,
  loading,
  errorMsg,
  busyAction,
  onSelectProject,
  onOpenOperation,
  onOpenIssueInJira,
  onInspectIssueContext,
  onStartCreateWizard,
  onLoadOperationById,
  onSeedDemoPlan,
  onSeedFlagshipScenario,
  onRefreshLive,
  onOpenGuide,
}) => {
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'CORE_BACKEND' | 'JIRA_PLAN'>('ALL');
  const [lifecycleFilter, setLifecycleFilter] = useState<'ALL' | OperationLifecycle>('ALL');
  const [healthFilter, setHealthFilter] = useState<'ALL' | HealthSeverity>('ALL');
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('updatedAt');
  const [sortAsc, setSortAsc] = useState(false);
  const [showIdLookup, setShowIdLookup] = useState(false);
  const [lookupId, setLookupId] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const healthRank: Record<HealthSeverity, number> = {
      CRITICAL: 0,
      DEGRADED: 1,
      CAUTION: 2,
      UNKNOWN: 3,
      NOMINAL: 4,
    };

    return operations
      .filter((op) => {
        if (kindFilter !== 'ALL' && op.sourceKind !== kindFilter) return false;
        if (lifecycleFilter !== 'ALL' && op.lifecycle !== lifecycleFilter) return false;
        if (healthFilter !== 'ALL' && op.health.overall !== healthFilter) return false;
        if (
          attentionOnly &&
          !op.mostImportantConcern &&
          op.interventions.filter((i) => !i.resolved).length === 0 &&
          op.health.overall === 'NOMINAL'
        ) {
          return false;
        }
        if (q) {
          const hay =
            `${op.code} ${op.id} ${op.name} ${op.owner} ${op.jiraProjectKey} ${op.linkedJiraKeys.join(' ')} ${op.mostImportantConcern ?? ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'updatedAt') cmp = a.updatedAt.localeCompare(b.updatedAt);
        else if (sortBy === 'code') cmp = a.code.localeCompare(b.code);
        else if (sortBy === 'lifecycle') cmp = a.lifecycle.localeCompare(b.lifecycle);
        else if (sortBy === 'health')
          cmp = healthRank[a.health.overall] - healthRank[b.health.overall];
        return sortAsc ? cmp : -cmp;
      });
  }, [
    operations,
    search,
    kindFilter,
    lifecycleFilter,
    healthFilter,
    attentionOnly,
    sortBy,
    sortAsc,
  ]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) setSortAsc((v) => !v);
    else {
      setSortBy(key);
      setSortAsc(key === 'code');
    }
  };

  return (
    <div className="pz-page-stack">
      <JiraBreadcrumbs
        items={[
          { label: 'PointZero' },
          { label: selectedProject || 'Installation' },
          { label: 'Operations' },
        ]}
      />

      <div className="pz-page-header">
        <div>
          <h1 className="pz-display-h1">
            <span>Operations</span>
            <InfoGuideTrigger
              topicId="OPERATIONS"
              label="Operations"
              onOpenGuide={onOpenGuide}
            />
          </h1>
          <p className="pz-display-sub">
            All engineering operations and cutover schedules linked to {selectedProject || 'your Jira workspace'}.
          </p>
        </div>

        <div className="pz-btn-group">
          {projects.length > 0 && (
            <select
              aria-label="Jira Project Filter"
              value={selectedProject}
              onChange={(e) => onSelectProject(e.target.value)}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.key}>
                  {p.key} — {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            className="pz-btn"
            disabled={!forgeAvailable || loading || Boolean(busyAction)}
            onClick={onRefreshLive}
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
          {onSeedFlagshipScenario && (
            <button
              type="button"
              className="pz-btn"
              disabled={!forgeAvailable || Boolean(busyAction)}
              onClick={onSeedFlagshipScenario}
            >
              {busyAction === 'seed-flagship'
                ? 'Loading Sample…'
                : 'Load Sample Operation'}
            </button>
          )}
          {onSeedDemoPlan && selectedProject && (
            <button
              type="button"
              className="pz-btn"
              disabled={!forgeAvailable || Boolean(busyAction)}
              onClick={onSeedDemoPlan}
            >
              {busyAction === 'seeding' ? 'Loading Sample…' : 'Load Sample Schedule'}
            </button>
          )}
          <button
            type="button"
            className="pz-btn pz-btn-primary"
            disabled={!forgeAvailable}
            onClick={onStartCreateWizard}
          >
            + New Operation
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="pz-filter-bar">
        <input
          type="text"
          className="pz-search-input"
          placeholder="Search name, code, Jira issue key, or concern…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />

        <select
          aria-label="Filter by Record Kind"
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
        >
          <option value="ALL">Type: All</option>
          <option value="CORE_BACKEND">Assurance Operations</option>
          <option value="JIRA_PLAN">Cutover Schedules</option>
        </select>

        <select
          aria-label="Filter by Lifecycle"
          value={lifecycleFilter}
          onChange={(e) => setLifecycleFilter(e.target.value as 'ALL' | OperationLifecycle)}
        >
          <option value="ALL">Stage: All</option>
          <option value="DRAFT">Draft</option>
          <option value="PLANNED">Planned</option>
          <option value="READY">Ready</option>
          <option value="IN_PROGRESS">In Progress</option>
          <option value="PAUSED">Paused</option>
          <option value="RECOVERING">Recovering</option>
          <option value="COMPLETED">Completed</option>
          <option value="FAILED">Failed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>

        <select
          aria-label="Filter by Operational Health"
          value={healthFilter}
          onChange={(e) => setHealthFilter(e.target.value as 'ALL' | HealthSeverity)}
        >
          <option value="ALL">Health: All</option>
          <option value="CRITICAL">Critical</option>
          <option value="DEGRADED">Degraded</option>
          <option value="CAUTION">Caution</option>
          <option value="NOMINAL">Nominal</option>
          <option value="UNKNOWN">Unknown</option>
        </select>

        <label className="pz-check-inline">
          <input
            type="checkbox"
            checked={attentionOnly}
            onChange={(e) => setAttentionOnly(e.target.checked)}
          />
          Attention needed
        </label>

        <button
          type="button"
          className="pz-link-btn"
          style={{ marginLeft: 4 }}
          onClick={() => setShowIdLookup((v) => !v)}
        >
          {showIdLookup ? 'Hide ID lookup' : 'Find by ID'}
        </button>

        <span className="pz-mono-num" style={{ marginLeft: 'auto', color: '#64748b' }}>
          {filtered.length} of {operations.length}
        </span>
      </div>

      {showIdLookup && (
        <div className="pz-lookup-strip">
          <span className="pz-muted">Jump directly to a shared Operation ID:</span>
          <div className="pz-btn-group">
            <input
              type="text"
              placeholder="Paste Operation ID…"
              value={lookupId}
              onChange={(e) => setLookupId(e.target.value)}
              style={{ width: 260 }}
            />
            <button
              type="button"
              className="pz-btn pz-btn-sm"
              disabled={!forgeAvailable || !lookupId.trim() || Boolean(busyAction)}
              onClick={() => void onLoadOperationById(lookupId.trim())}
            >
              {busyAction === 'load-core-op' ? 'Loading…' : 'Open'}
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="pz-error-banner" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      {!forgeAvailable ? (
        <div className="pz-empty-card">
          Atlassian Forge bridge is not available outside a Jira host.
        </div>
      ) : loading && operations.length === 0 ? (
        <div className="pz-empty-card">Loading Operations and Cutover Plans from Forge backend…</div>
      ) : filtered.length === 0 ? (
        <div className="pz-empty-card">
          <p>
            {operations.length === 0
              ? `No Core Operations loaded and no Cutover Plans found for ${selectedProject || 'this project'}.`
              : 'No records match your current filter criteria.'}
          </p>
          {operations.length > 0 && (
            <button
              type="button"
              className="pz-btn pz-btn-sm"
              onClick={() => {
                setSearch('');
                setKindFilter('ALL');
                setLifecycleFilter('ALL');
                setHealthFilter('ALL');
                setAttentionOnly(false);
              }}
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="pz-table-container">
          <table className="pz-eng-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="pz-sort-btn" onClick={() => toggleSort('code')}>
                    Record &amp; Version {sortBy === 'code' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th>Jira Scope</th>
                <th>Owner</th>
                <th>
                  <button
                    type="button"
                    className="pz-sort-btn"
                    onClick={() => toggleSort('lifecycle')}
                  >
                    Lifecycle {sortBy === 'lifecycle' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th>
                  <button type="button" className="pz-sort-btn" onClick={() => toggleSort('health')}>
                    Health {sortBy === 'health' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th>Outstanding Concern / Gap</th>
                <th>
                  <button
                    type="button"
                    className="pz-sort-btn"
                    onClick={() => toggleSort('updatedAt')}
                  >
                    Updated {sortBy === 'updatedAt' ? (sortAsc ? '↑' : '↓') : ''}
                  </button>
                </th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filtered.map((op) => (
                <tr
                  key={op.id}
                  className="pz-table-row-clickable"
                  onClick={() => onOpenOperation(op.id)}
                >
                  <td>
                    <div className="pz-td-op">
                      <div className="pz-op-code-row">
                        <span
                          className={`pz-tag ${
                            op.sourceKind === 'CORE_BACKEND' ? 'pz-tag-purple' : 'pz-tag-info'
                          }`}
                        >
                          {op.sourceKind === 'CORE_BACKEND' ? 'ASSURANCE' : 'CUTOVER'}
                        </span>
                        <span className="pz-mono-code">{op.code}</span>
                        <span className="pz-version-chip">v{op.stateVersion}</span>
                      </div>
                      <strong className="pz-op-name-link">{op.name}</strong>
                      <span className="pz-muted" style={{ fontSize: 11.5 }}>
                        {op.scheduledWindow}
                      </span>
                    </div>
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="pz-td-jira-cell">
                      <div className="pz-td-jira-top">
                        <JiraProjectBadge projectKey={op.jiraProjectKey} />
                        <span className="pz-muted" style={{ fontSize: 11.5 }}>
                          {op.linkedJiraKeys.length} issue{op.linkedJiraKeys.length === 1 ? '' : 's'}
                        </span>
                      </div>
                      {op.linkedJiraKeys.length > 0 && (
                        <div className="pz-td-issue-chips">
                          {op.linkedJiraKeys.slice(0, 3).map((jk) => (
                            <JiraIssueChip
                              key={jk}
                              issueKey={jk}
                              compact
                              onClick={() => onOpenIssueInJira(jk)}
                              onInspectContext={() => onInspectIssueContext(op.id, jk)}
                            />
                          ))}
                          {op.linkedJiraKeys.length > 3 && (
                            <span className="pz-muted" style={{ fontSize: 11 }}>
                              +{op.linkedJiraKeys.length - 3} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                  <td>
                    <UserAvatarChip name={op.owner} />
                  </td>
                  <td>
                    <LifecycleBadge lifecycle={op.lifecycle} />
                  </td>
                  <td>
                    <HealthBadge health={op.health.overall} />
                  </td>
                  <td className="pz-concern-cell">
                    {op.mostImportantConcern ? (
                      <span className="pz-concern-text">{op.mostImportantConcern}</span>
                    ) : (
                      <span className="pz-muted">None reported</span>
                    )}
                  </td>
                  <td>
                    <span className="pz-mono-num">
                      {new Date(op.updatedAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="pz-btn pz-btn-sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenOperation(op.id);
                      }}
                    >
                      Open →
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
