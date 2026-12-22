import { OperationOutcome, OperationScope } from './operation';
import { TaskValidationIssue } from './task.validation';

export interface OperationInput {
  name: string;
  description: string;
  outcome: OperationOutcome;
  scope: OperationScope;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function validateStringArray(
  value: unknown,
  field: string,
  required: boolean,
): TaskValidationIssue[] {
  const issues: TaskValidationIssue[] = [];

  if (!Array.isArray(value)) {
    return [{
      code: 'INVALID_STRING_ARRAY',
      field,
      message: field + ' must be an array of non-empty strings.',
    }];
  }

  if (required && value.length === 0) {
    issues.push({
      code: 'EMPTY_REQUIRED_ARRAY',
      field,
      message: field + ' must contain at least one item.',
    });
  }

  value.forEach((item, index) => {
    if (!isNonEmptyString(item)) {
      issues.push({
        code: 'INVALID_STRING_ARRAY_ITEM',
        field: field + '[' + index + ']',
        message: field + ' items must be non-empty strings.',
      });
    }
  });

  return issues;
}

export function validateOperationInput(
  input: unknown,
): TaskValidationIssue[] {
  if (!isRecord(input)) {
    return [{
      code: 'INVALID_OPERATION_INPUT',
      field: 'input',
      message: 'Operation input must be an object.',
    }];
  }

  const issues: TaskValidationIssue[] = [];

  if (!isNonEmptyString(input.name)) {
    issues.push({
      code: 'MISSING_OPERATION_NAME',
      field: 'name',
      message: 'Operation name is required.',
    });
  }

  if (!isNonEmptyString(input.description)) {
    issues.push({
      code: 'MISSING_OPERATION_DESCRIPTION',
      field: 'description',
      message: 'Operation description is required.',
    });
  }

  if (!isRecord(input.outcome)) {
    issues.push({
      code: 'INVALID_OPERATION_OUTCOME',
      field: 'outcome',
      message: 'Operation outcome must be an object.',
    });
  } else {
    if (!isNonEmptyString(input.outcome.description)) {
      issues.push({
        code: 'MISSING_OUTCOME_DESCRIPTION',
        field: 'outcome.description',
        message: 'Outcome description is required.',
      });
    }

    issues.push(...validateStringArray(
      input.outcome.successCriteria,
      'outcome.successCriteria',
      true,
    ));
  }

  if (!isRecord(input.scope)) {
    issues.push({
      code: 'INVALID_OPERATION_SCOPE',
      field: 'scope',
      message: 'Operation scope must be an object.',
    });
  } else {
    issues.push(...validateStringArray(
      input.scope.included,
      'scope.included',
      true,
    ));

    issues.push(...validateStringArray(
      input.scope.excluded,
      'scope.excluded',
      false,
    ));
  }

  return issues;
}