import { describe, expect, it } from 'vitest';
import { validateOperationInput } from '../operation-input.validation';

const validInput = {
  name: 'Database Migration',
  description: 'Migrate the production database safely.',
  outcome: {
    description: 'Migration completes successfully.',
    successCriteria: ['Data integrity verified'],
  },
  scope: {
    included: ['Primary database'],
    excluded: [],
  },
};

describe('validateOperationInput', () => {
  it('accepts valid input', () => {
    expect(validateOperationInput(validInput)).toHaveLength(0);
  });

  it('rejects null input', () => {
    expect(validateOperationInput(null).some(
      issue => issue.code === 'INVALID_OPERATION_INPUT',
    )).toBe(true);
  });

  it('rejects blank name and description', () => {
    const issues = validateOperationInput({
      ...validInput,
      name: ' ',
      description: '',
    });

    expect(issues.some(issue => issue.code === 'MISSING_OPERATION_NAME')).toBe(true);
    expect(issues.some(issue => issue.code === 'MISSING_OPERATION_DESCRIPTION')).toBe(true);
  });

  it('rejects malformed outcome', () => {
    expect(validateOperationInput({
      ...validInput,
      outcome: null,
    }).some(issue => issue.code === 'INVALID_OPERATION_OUTCOME')).toBe(true);
  });

  it('requires an outcome description', () => {
    expect(validateOperationInput({
      ...validInput,
      outcome: { ...validInput.outcome, description: ' ' },
    }).some(issue => issue.code === 'MISSING_OUTCOME_DESCRIPTION')).toBe(true);
  });

  it('requires at least one success criterion', () => {
    expect(validateOperationInput({
      ...validInput,
      outcome: { ...validInput.outcome, successCriteria: [] },
    }).some(issue => issue.field === 'outcome.successCriteria')).toBe(true);
  });

  it('rejects blank success criteria', () => {
    expect(validateOperationInput({
      ...validInput,
      outcome: { ...validInput.outcome, successCriteria: ['Valid', ' '] },
    }).some(issue => issue.code === 'INVALID_STRING_ARRAY_ITEM')).toBe(true);
  });

  it('requires at least one included scope item', () => {
    expect(validateOperationInput({
      ...validInput,
      scope: { ...validInput.scope, included: [] },
    }).some(issue => issue.field === 'scope.included')).toBe(true);
  });

  it('allows empty excluded scope', () => {
    expect(validateOperationInput(validInput)).toHaveLength(0);
  });

  it('rejects malformed scope arrays', () => {
    const issues = validateOperationInput({
      ...validInput,
      scope: { included: 'database', excluded: null },
    });

    expect(issues.filter(issue => issue.code === 'INVALID_STRING_ARRAY')).toHaveLength(2);
  });
});