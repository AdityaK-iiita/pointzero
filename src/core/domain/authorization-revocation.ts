export interface AuthorizationRevocation {
  id: string;
  authorizationId: string;
  operationId: string;
  actorId: string;
  reason: string;
  revokedAt: string;
  operationStateVersion: number;
}