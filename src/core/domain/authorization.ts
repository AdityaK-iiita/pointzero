export type AuthorizationOutcome =
  | 'AUTHORIZED'
  | 'REJECTED';

export interface OperationAuthorization {
  id: string;
  operationId: string;
  decisionId: string;
  actorId: string;
  outcome: AuthorizationOutcome;
  explanation: string;
  authorizedAt: string;
  operationStateVersion: number;
}