import { AssessmentStatus } from './assessment';

export type SafetyRequirementCategory =
  | 'BACKUP'
  | 'REDUNDANCY'
  | 'AUTHORIZATION'
  | 'PREFLIGHT'
  | 'MONITORING'
  | 'CHANGE_CONTROL'
  | 'CUSTOM';

export interface SafetyRequirement {
  id: string;
  operationId: string;
  name: string;
  description: string;
  category: SafetyRequirementCategory;
}

export interface SafetyCheck {
  id: string;
  requirementId: string;
  status: AssessmentStatus;
  explanation: string;
  evidenceObservationIds: string[];
  requiredClaimAssessmentIds: string[];
}