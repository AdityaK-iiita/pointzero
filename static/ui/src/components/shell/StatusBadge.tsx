import React from 'react';
import {
  AssessmentStatus,
  AuthorizationValidity,
  HealthSeverity,
  OperationLifecycle,
  ProvenanceKind,
  UncertaintyLevel,
} from '../../types';

export const LifecycleBadge: React.FC<{ lifecycle: OperationLifecycle }> = ({
  lifecycle,
}) => {
  const toneMap: Record<OperationLifecycle, string> = {
    DRAFT: 'neutral',
    PLANNED: 'info',
    READY: 'success',
    IN_PROGRESS: 'info',
    PAUSED: 'warning',
    RECOVERING: 'purple',
    COMPLETED: 'success',
    FAILED: 'danger',
    CANCELLED: 'neutral',
  };
  return (
    <span className={`pz-pill pz-pill-${toneMap[lifecycle]}`}>
      <span className="pz-pill-dot" />
      {lifecycle.replace('_', ' ')}
    </span>
  );
};

export const HealthBadge: React.FC<{
  health: HealthSeverity;
  label?: string;
}> = ({ health, label }) => {
  const toneMap: Record<HealthSeverity, string> = {
    NOMINAL: 'success',
    CAUTION: 'warning',
    DEGRADED: 'warning',
    CRITICAL: 'danger',
    UNKNOWN: 'neutral',
  };
  return (
    <span className={`pz-pill pz-pill-${toneMap[health]}`}>
      {label ? `${label}: ` : ''}
      {health}
    </span>
  );
};

export const AssessmentBadge: React.FC<{ status: AssessmentStatus }> = ({
  status,
}) => {
  const toneMap: Record<AssessmentStatus, string> = {
    SATISFIED: 'success',
    VIOLATED: 'danger',
    UNKNOWN: 'warning',
    NOT_APPLICABLE: 'neutral',
  };
  return (
    <span className={`pz-pill pz-pill-${toneMap[status]}`}>
      {status.replace('_', ' ')}
    </span>
  );
};

export const AuthorizationBadge: React.FC<{ status: AuthorizationValidity }> = ({
  status,
}) => {
  const map: Record<AuthorizationValidity, { tone: string; text: string }> = {
    AUTHORIZED_ACTIVE: { tone: 'success', text: 'AUTHORIZED (ACTIVE)' },
    PENDING_APPROVAL: { tone: 'warning', text: 'PENDING APPROVAL' },
    INVALIDATED_BY_CHANGE: { tone: 'danger', text: 'INVALIDATED BY CHANGE' },
    NOT_REQUESTED: { tone: 'neutral', text: 'NOT REQUESTED' },
    REJECTED: { tone: 'danger', text: 'REJECTED' },
    REVOKED: { tone: 'danger', text: 'REVOKED' },
  };
  const cfg = map[status];
  return <span className={`pz-pill pz-pill-${cfg.tone}`}>{cfg.text}</span>;
};

export const UncertaintyBadge: React.FC<{ level: UncertaintyLevel }> = ({
  level,
}) => {
  const tone =
    level === 'ACCEPTABLE'
      ? 'success'
      : level === 'MITIGABLE'
        ? 'warning'
        : 'danger';
  return <span className={`pz-pill pz-pill-${tone}`}>{level} UNCERTAINTY</span>;
};

export const ProvenanceBadge: React.FC<{ provenance: ProvenanceKind }> = ({
  provenance,
}) => {
  const map: Record<ProvenanceKind, { cls: string; label: string }> = {
    SYSTEM_OBSERVED: { cls: 'observed', label: 'SYSTEM-VERIFIED' },
    HUMAN_REPORTED: { cls: 'reported', label: 'HUMAN-REPORTED' },
    INFERRED: { cls: 'inferred', label: 'INFERRED' },
  };
  const cfg = map[provenance];
  return <span className={`pz-prov-tag ${cfg.cls}`}>{cfg.label}</span>;
};
