import { describe, expect, it } from 'vitest';

import { createDraftOperation } from '../operation.factory';

const validInput = {
  name: '  Hardware Cutover  ',
  description: '  Execute firmware migration  ',
  outcome: {
    description: '  Migration completed safely  ',
    successCriteria: ['  Firmware verified  '],
  },
  scope: {
    included: ['  Controller A  '],
    excluded: ['  Legacy controller B  '],
  },
};

describe('createDraftOperation', () => {
  it('creates a normalized draft operation', () => {
    const operation = createDraftOperation(validInput);

    expect(operation.name).toBe('Hardware Cutover');
    expect(operation.description).toBe('Execute firmware migration');
    expect(operation.outcome.description).toBe('Migration completed safely');
    expect(operation.outcome.successCriteria).toEqual(['Firmware verified']);
    expect(operation.scope).toEqual({
      included: ['Controller A'],
      excluded: ['Legacy controller B'],
    });
    expect(operation.lifecycle).toBe('DRAFT');
    expect(operation.stateVersion).toBe(0);
  });

  it('generates a unique ID for each operation', () => {
    const first = createDraftOperation(validInput);
    const second = createDraftOperation(validInput);

    expect(first.id).not.toBe(second.id);
  });

  it('sets valid creation and update timestamps', () => {
    const operation = createDraftOperation(validInput);

    expect(Number.isFinite(Date.parse(operation.createdAt))).toBe(true);
    expect(Number.isFinite(Date.parse(operation.updatedAt))).toBe(true);
    expect(operation.createdAt).toBe(operation.updatedAt);
  });

  it('rejects invalid input', () => {
    expect(() => createDraftOperation(null)).toThrow(
      'Invalid operation input',
    );
  });

  it('rejects missing required success criteria', () => {
    expect(() =>
      createDraftOperation({
        ...validInput,
        outcome: {
          ...validInput.outcome,
          successCriteria: [],
        },
      }),
    ).toThrow('outcome.successCriteria');
  });
});