import { randomUUID } from 'node:crypto';

import { Operation } from './operation';
import { validateOperationInput } from './operation-input.validation';

export function createDraftOperation(input: unknown): Operation {
  const issues = validateOperationInput(input);

  if (issues.length > 0) {
    throw new Error(
      'Invalid operation input: ' +
      issues.map(issue => issue.field + ': ' + issue.message).join('; '),
    );
  }

  const validInput = input as {
    name: string;
    description: string;
    outcome: {
      description: string;
      successCriteria: string[];
    };
    scope: {
      included: string[];
      excluded: string[];
    };
  };

  const now = new Date().toISOString();

  return {
    id: randomUUID(),
    name: validInput.name.trim(),
    description: validInput.description.trim(),
    outcome: {
      description: validInput.outcome.description.trim(),
      successCriteria: validInput.outcome.successCriteria.map(value => value.trim()),
    },
    scope: {
      included: validInput.scope.included.map(value => value.trim()),
      excluded: validInput.scope.excluded.map(value => value.trim()),
    },
    lifecycle: 'DRAFT',
    createdAt: now,
    updatedAt: now,
    stateVersion: 0,
  };
}