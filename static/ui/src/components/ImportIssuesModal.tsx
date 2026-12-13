import React, { useEffect, useState } from 'react';
import { invoke } from '../bridge';
import { ReversibilityClass, TaskPhase } from '../types';

interface ImportCandidate {
  key: string;
  summary: string;
  statusName: string;
  issueTypeName: string;
  assigneeName: string;
  alreadyInPlan: boolean;
}

interface Props {
  open: boolean;
  projectKey: string;
  planSlug: string;
  busy: boolean;
  onCancel: () => void;
  onImport: (values: {
    issueKeys: string[];
    defaultPhase: TaskPhase;
    defaultPlannedMinutes: number;
    defaultReversibility: ReversibilityClass;
    defaultConsumesRto: boolean;
  }) => void;
}

const PHASES: TaskPhase[] = [
  'PREFLIGHT',
  'CUTOVER',
  'VALIDATE',
  'GO_LIVE',
  'POST_LIVE',
  'ROLLBACK',
];
const REVERSIBILITIES: ReversibilityClass[] = [
  'REVERSIBLE',
  'COMPENSATABLE',
  'IRREVERSIBLE',
];

export const ImportIssuesModal: React.FC<Props> = ({
  open,
  projectKey,
  planSlug,
  busy,
  onCancel,
  onImport,
}) => {
  const [searchMode, setSearchMode] = useState<'PROJECT' | 'EPIC' | 'JQL'>('PROJECT');
  const [epicKey, setEpicKey] = useState('');
  const [customJql, setCustomJql] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [activeJql, setActiveJql] = useState('');
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);

  const [defaultPhase, setDefaultPhase] = useState<TaskPhase>('CUTOVER');
  const [defaultPlannedMinutes, setDefaultPlannedMinutes] = useState(20);
  const [defaultReversibility, setDefaultReversibility] =
    useState<ReversibilityClass>('REVERSIBLE');
  const [defaultConsumesRto, setDefaultConsumesRto] = useState(true);

  const runSearch = async (mode = searchMode) => {
    try {
      setSearching(true);
      setSearchError(null);
      const res = await invoke<{ jql: string; issues: ImportCandidate[] }>(
        'searchJiraIssuesForImport',
        {
          projectKey,
          planSlug,
          epicKey: mode === 'EPIC' ? epicKey : undefined,
          customJql: mode === 'JQL' ? customJql : undefined,
        }
      );
      setActiveJql(res.jql);
      setCandidates(res.issues);
      setSelectedKeys([]);
    } catch (e) {
      setSearchError(e instanceof Error ? e.message : 'Jira search failed');
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    if (open && projectKey && planSlug) {
      void runSearch('PROJECT');
    }
  }, [open, projectKey, planSlug]);

  if (!open) return null;

  const selectable = candidates.filter((c) => !c.alreadyInPlan);

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectAllAvailable = () => {
    if (selectedKeys.length === selectable.length) {
      setSelectedKeys([]);
    } else {
      setSelectedKeys(selectable.map((c) => c.key));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedKeys.length === 0 || busy) return;
    onImport({
      issueKeys: selectedKeys,
      defaultPhase,
      defaultPlannedMinutes,
      defaultReversibility,
      defaultConsumesRto,
    });
  };

  return (
    <div className="pz-modal-backdrop" role="dialog" aria-modal="true">
      <form className="pz-modal pz-modal-wide" onSubmit={handleSubmit}>
        <div className="pz-modal-head primary">
          <h3>Import Existing Jira Issues into {planSlug}</h3>
        </div>

        <div className="pz-modal-body">
          <p className="pz-muted" style={{ fontSize: 12 }}>
            Existing Jira <code>Blocks</code> links, assignees, and customer labels stay intact. PointZero only adds <code>pz-plan-{planSlug}</code> and cutover metadata.
          </p>

          {/* Search Mode Switcher */}
          <div className="pz-import-search-row">
            <select
              value={searchMode}
              onChange={(e) => setSearchMode(e.target.value as 'PROJECT' | 'EPIC' | 'JQL')}
            >
              <option value="PROJECT">Recent in {projectKey}</option>
              <option value="EPIC">By Parent Epic Key</option>
              <option value="JQL">Custom JQL Query</option>
            </select>

            {searchMode === 'EPIC' && (
              <input
                value={epicKey}
                onChange={(e) => setEpicKey(e.target.value)}
                placeholder={`e.g., ${projectKey}-12`}
                style={{ flex: 1 }}
              />
            )}

            {searchMode === 'JQL' && (
              <input
                value={customJql}
                onChange={(e) => setCustomJql(e.target.value)}
                placeholder={`project = ${projectKey} AND labels = "release-2026"`}
                style={{ flex: 1 }}
              />
            )}

            <button
              type="button"
              className="pz-btn"
              disabled={searching}
              onClick={() => void runSearch(searchMode)}
            >
              {searching ? 'Searching Jira...' : 'Fetch Issues'}
            </button>
          </div>

          {activeJql && (
            <div className="pz-muted" style={{ fontSize: 11 }}>
              Query: <code>{activeJql}</code> ({candidates.length} found)
            </div>
          )}

          {searchError && <div className="pz-error-banner">{searchError}</div>}

          {/* Candidate List */}
          <div className="pz-import-list-head">
            <span>
              <strong>{selectedKeys.length}</strong> selected ({selectable.length} available to import)
            </span>
            {selectable.length > 0 && (
              <button
                type="button"
                className="pz-link-btn"
                onClick={selectAllAvailable}
              >
                {selectedKeys.length === selectable.length ? 'Clear All' : 'Select All Available'}
              </button>
            )}
          </div>

          <div className="pz-import-list">
            {candidates.length === 0 ? (
              <div className="pz-muted" style={{ padding: 14, textAlign: 'center' }}>
                {searching ? 'Querying Jira...' : 'No Jira issues matched that filter.'}
              </div>
            ) : (
              candidates.map((c) => (
                <label
                  key={c.key}
                  className={`pz-import-row ${c.alreadyInPlan ? 'in-plan' : ''}`}
                >
                  <input
                    type="checkbox"
                    disabled={c.alreadyInPlan}
                    checked={c.alreadyInPlan || selectedKeys.includes(c.key)}
                    onChange={() => toggleKey(c.key)}
                  />
                  <div className="pz-import-row-main">
                    <div>
                      <strong>{c.key}</strong> {c.summary}
                    </div>
                    <div className="pz-import-row-meta">
                      {c.issueTypeName} · {c.assigneeName} · {c.statusName}
                    </div>
                  </div>
                  {c.alreadyInPlan && (
                    <span className="pz-meta-chip">In Plan</span>
                  )}
                </label>
              ))
            )}
          </div>

          {/* Default Cutover Metadata Applied on Import */}
          <div className="pz-form-row-3">
            <label className="pz-modal-field">
              Default Phase
              <select
                value={defaultPhase}
                onChange={(e) => setDefaultPhase(e.target.value as TaskPhase)}
              >
                {PHASES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>

            <label className="pz-modal-field">
              Default Minutes
              <input
                type="number"
                min={1}
                max={1440}
                value={defaultPlannedMinutes}
                onChange={(e) =>
                  setDefaultPlannedMinutes(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>

            <label className="pz-modal-field">
              Reversibility
              <select
                value={defaultReversibility}
                onChange={(e) =>
                  setDefaultReversibility(e.target.value as ReversibilityClass)
                }
              >
                {REVERSIBILITIES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>
          </div>

          <label className="pz-checkbox-inline">
            <input
              type="checkbox"
              checked={defaultConsumesRto}
              onChange={(e) => setDefaultConsumesRto(e.target.checked)}
            />
            Imported tasks consume Production RTO by default (editable inline in Runbook Matrix)
          </label>
        </div>

        <div className="pz-modal-foot">
          <button type="button" className="pz-btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="pz-btn pz-btn-primary"
            disabled={busy || selectedKeys.length === 0}
          >
            {busy
              ? 'Importing from Jira...'
              : `Import ${selectedKeys.length} Jira Issue${selectedKeys.length === 1 ? '' : 's'}`}
          </button>
        </div>
      </form>
    </div>
  );
};