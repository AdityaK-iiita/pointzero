import React from 'react';
import {
  ControlRoomSection,
  OperationRecord,
} from '../../types';
import {
  JiraBreadcrumbs,
  JiraProjectBadge,
  UserAvatarChip,
} from '../shell/JiraPrimitives';
import {
  HealthBadge,
  LifecycleBadge,
} from '../shell/StatusBadge';

interface Props {
  operation: OperationRecord;
  activeSection: ControlRoomSection;
  onSelectSection: (section: ControlRoomSection) => void;
  onBackToOperations: () => void;
  children: React.ReactNode;
}

const SECTIONS: Array<{ id: ControlRoomSection; label: string }> = [
  { id: 'OVERVIEW', label: 'Overview' },
  { id: 'CONFIGURATION', label: 'Configuration' },
  { id: 'ASSESSMENT', label: 'Assessment' },
  { id: 'EXECUTION', label: 'Execution' },
  { id: 'RECOVERY', label: 'Recovery' },
  { id: 'EVIDENCE', label: 'Evidence' },
];

export const ControlRoomShell: React.FC<Props> = ({
  operation,
  activeSection,
  onSelectSection,
  onBackToOperations,
  children,
}) => {
  const openInterventions = operation.interventions.filter((i) => !i.resolved).length;
  const activeMeta = SECTIONS.find((s) => s.id === activeSection) ?? SECTIONS[0];

  return (
    <div className="pz-control-room">
      <JiraBreadcrumbs
        items={[
          { label: 'PointZero' },
          { label: 'Operations', onClick: onBackToOperations },
          { label: operation.code, onClick: () => onSelectSection('OVERVIEW') },
          { label: activeMeta.label },
        ]}
      />

      <div className="pz-cr-context-bar">
        <div className="pz-cr-top-row">
          <div className="pz-cr-identity">
            <span className="pz-tag pz-tag-info">
              {operation.sourceKind === 'CORE_BACKEND' ? 'ASSURANCE OPERATION' : 'CUTOVER SCHEDULE'}
            </span>
            <JiraProjectBadge projectKey={operation.jiraProjectKey} />
            <span className="pz-mono-code pz-cr-code">{operation.code}</span>
            <h2 className="pz-cr-title">{operation.name}</h2>
          </div>

          <div className="pz-cr-status-cluster">
            <UserAvatarChip name={operation.owner} />
            <div className="pz-cr-kv" title={`Operation revision v${operation.stateVersion}, configuration v${operation.aggregateVersion}`}>
              <span>Revision</span>
              <strong>v{operation.stateVersion}</strong>
            </div>
            <div className="pz-cr-kv">
              <span>Stage</span>
              <LifecycleBadge lifecycle={operation.lifecycle} />
            </div>
            <div className="pz-cr-kv">
              <span>Health</span>
              <HealthBadge health={operation.health.overall} />
            </div>
          </div>
        </div>

        <nav className="pz-cr-subnav" aria-label="Operation Control Room Sections">
          {SECTIONS.map((s) => {
            const isActive = activeSection === s.id;
            const count =
              s.id === 'EXECUTION' && openInterventions > 0 ? openInterventions : null;
            return (
              <button
                key={s.id}
                type="button"
                className={`pz-cr-tab ${isActive ? 'is-active' : ''}`}
                onClick={() => onSelectSection(s.id)}
              >
                <span>{s.label}</span>
                {count !== null && <span className="pz-cr-tab-badge">{count}</span>}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pz-cr-body">{children}</div>
    </div>
  );
};
