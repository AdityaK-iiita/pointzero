export type EvidenceSourceType =
  | 'HUMAN'
  | 'MONITORING'
  | 'CI_CD'
  | 'DATABASE'
  | 'EXTERNAL_SYSTEM'
  | 'INTERNAL_SYSTEM';

export interface EvidenceSource {
  id: string;
  type: EvidenceSourceType;
  name: string;
  description: string;
}

export type ObservationValue =
  | { type: 'STRING'; value: string }
  | { type: 'NUMBER'; value: number; unit: string | null }
  | { type: 'BOOLEAN'; value: boolean }
  | { type: 'UNKNOWN'; reason: string };

export interface EvidenceReference {
  entityType: 'OPERATION' | 'TASK' | 'RECOVERY_PATH';
  entityId: string;
}

export interface Observation {
  id: string;
  sourceId: string;
  operationId: string;
  reference: EvidenceReference;
  subject: string;
  value: ObservationValue;
  observedAt: string;
  recordedAt: string;
  supersedesObservationId: string | null;
}
