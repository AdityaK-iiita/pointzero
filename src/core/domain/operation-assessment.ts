import { AssessmentStatus, DimensionAssessment } from './assessment';

export interface OperationAssessment {
  id: string;
  operationId: string;
  status: AssessmentStatus;
  dimensions: DimensionAssessment[];
  evaluatedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}