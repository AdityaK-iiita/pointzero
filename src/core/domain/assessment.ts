import { EvidenceReference } from './evidence';

export type AssessmentDimension =
  | 'FEASIBILITY'
  | 'SAFETY'
  | 'RECOVERABILITY';

export type AssessmentStatus =
  | 'SATISFIED'
  | 'VIOLATED'
  | 'UNKNOWN'
  | 'NOT_APPLICABLE';

export interface AssessmentFinding {
  code: string;
  status: AssessmentStatus;
  message: string;
  reference: EvidenceReference | null;
  evidenceObservationIds: string[];
  claimAssessmentIds: string[];
}

export interface DimensionAssessment {
  id: string;
  operationId: string;
  dimension: AssessmentDimension;
  status: AssessmentStatus;
  findings: AssessmentFinding[];
  explanation: string;
  evaluatedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}
