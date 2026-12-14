import { EvidenceReference, ObservationValue } from './evidence';

export interface Claim {
  id: string;
  operationId: string;
  statement: string;
  reference: EvidenceReference;
  subject: string;
  expectedValue: ObservationValue;
  createdAt: string;
}

export type ClaimAssessmentStatus =
  | 'SUPPORTED'
  | 'CONTRADICTED'
  | 'INSUFFICIENT';

export interface ClaimAssessment {
  id: string;
  claimId: string;
  operationId: string;
  status: ClaimAssessmentStatus;
  supportingObservationIds: string[];
  contradictingObservationIds: string[];
  explanation: string;
  evaluatedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}