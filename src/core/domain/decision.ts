
export type OperationDecisionOutcome =
  | 'PERMIT'
  | 'DENY'
  | 'DEFER';

export interface OperationDecision {
  id: string;
  operationId: string;
  assessmentId: string;
  outcome: OperationDecisionOutcome;
  explanation: string;
  decidedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}
