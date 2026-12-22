import { Operation } from '../domain/operation';

export interface OperationConcurrencyContext {
  operation: Operation;
  expectedStateVersion: number;
}

export function assertExpectedOperationVersion(
  context: OperationConcurrencyContext,
): void {
  const { operation, expectedStateVersion } = context;

  if (
    !Number.isInteger(expectedStateVersion) ||
    expectedStateVersion < 0
  ) {
    throw new Error(
      'Expected operation state version must be a non-negative integer.',
    );
  }

  if (
    !Number.isInteger(operation.stateVersion) ||
    operation.stateVersion < 0
  ) {
    throw new Error(
      'Current operation state version must be a non-negative integer.',
    );
  }

  if (expectedStateVersion !== operation.stateVersion) {
    throw new Error(
      `Stale operation update: expected version ${expectedStateVersion}, current version ${operation.stateVersion}.`,
    );
  }
}