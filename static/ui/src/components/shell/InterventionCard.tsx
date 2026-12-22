import React from 'react';
import { InterventionRecord, UserRoleLens } from '../../types';
import { ProvenanceBadge } from './StatusBadge';

interface Props {
  intervention: InterventionRecord;
  roleLens?: UserRoleLens;
  onOpenOperation: (
    operationId: string,
    section?: 'OVERVIEW' | 'ASSESSMENT' | 'EXECUTION' | 'RECOVERY'
  ) => void;
  compact?: boolean;
}

export const InterventionCard: React.FC<Props> = ({
  intervention,
  onOpenOperation,
  compact = false,
}) => {
  const sevClass = `sev-${intervention.severity.toLowerCase()}`;

  return (
    <article className={`pz-intervention-card ${sevClass}`}>
      <div className="pz-int-header">
        <div className="pz-int-title-group">
          <span className={`pz-sev-pill ${sevClass}`}>{intervention.severity}</span>
          <span className="pz-mono-code">{intervention.operationCode}</span>
          <h4 className="pz-int-title">{intervention.title}</h4>
        </div>
        <div className="pz-int-meta-right">
          <ProvenanceBadge provenance={intervention.provenance} />
          <span className="pz-meta-chip">{intervention.timeSensitivity}</span>
        </div>
      </div>

      <div className={`pz-int-grid-2x2 ${compact ? 'is-compact' : ''}`}>
        <div className="pz-int-quad">
          <div className="pz-int-quad-lbl">Observed fact</div>
          <ul className="pz-int-facts">
            {intervention.observedFacts.map((fact, idx) => (
              <li key={idx}>{fact}</li>
            ))}
          </ul>
        </div>

        <div className="pz-int-quad">
          <div className="pz-int-quad-lbl">Operational interpretation</div>
          <p className="pz-int-copy">{intervention.operationalInterpretation}</p>
        </div>

        <div className="pz-int-quad">
          <div className="pz-int-quad-lbl">Affected scope &amp; PNR proximity</div>
          <div className="pz-int-affected">
            {intervention.affectedEntities.tasks.length > 0 && (
              <span>
                <strong>Tasks:</strong>{' '}
                <code>{intervention.affectedEntities.tasks.join(', ')}</code>
              </span>
            )}
            {intervention.affectedEntities.dependencies.length > 0 && (
              <span>
                <strong>Dependencies:</strong>{' '}
                {intervention.affectedEntities.dependencies.join(', ')}
              </span>
            )}
          </div>
          <div className="pz-int-owner">
            PNR Proximity: <span>{intervention.proximityToPnr}</span>
          </div>
        </div>

        <div className="pz-int-quad">
          <div className="pz-int-quad-lbl">If nobody acts &amp; required action</div>
          <div className="pz-int-subrow">
            <strong className="text-danger">{intervention.consequenceOfInaction}</strong>
          </div>
          <p className="pz-int-action-box">
            <strong>Next:</strong> {intervention.requiredAction}
          </p>
        </div>
      </div>

      <div className="pz-int-footer">
        <div className="pz-int-ack-status">
          <span className="pz-muted">Reported by backend evaluator</span>
        </div>
        <div className="pz-btn-group">
          <button
            type="button"
            className="pz-btn pz-btn-sm"
            onClick={() => onOpenOperation(intervention.operationId, 'ASSESSMENT')}
          >
            Inspect Assessment
          </button>
          <button
            type="button"
            className="pz-btn pz-btn-sm pz-btn-primary"
            onClick={() => onOpenOperation(intervention.operationId, 'EXECUTION')}
          >
            Open Execution →
          </button>
        </div>
      </div>
    </article>
  );
};
