import { describe, expect, it } from 'vitest';
import { aggregateAssessmentStatus } from '../assessment-aggregation';

describe('aggregateAssessmentStatus', () => {
  it('returns UNKNOWN when there are no findings', () => expect(aggregateAssessmentStatus([])).toBe('UNKNOWN'));
  it('prioritizes VIOLATED over every other status', () => expect(aggregateAssessmentStatus(['SATISFIED', 'UNKNOWN', 'VIOLATED'])).toBe('VIOLATED'));
  it('returns UNKNOWN when no violation exists but uncertainty remains', () => expect(aggregateAssessmentStatus(['SATISFIED', 'UNKNOWN'])).toBe('UNKNOWN'));
  it('returns NOT_APPLICABLE when every finding is not applicable', () => expect(aggregateAssessmentStatus(['NOT_APPLICABLE', 'NOT_APPLICABLE'])).toBe('NOT_APPLICABLE'));
  it('returns SATISFIED when satisfied and not-applicable findings coexist', () => expect(aggregateAssessmentStatus(['SATISFIED', 'NOT_APPLICABLE'])).toBe('SATISFIED'));
  it('returns SATISFIED when all findings are satisfied', () => expect(aggregateAssessmentStatus(['SATISFIED', 'SATISFIED'])).toBe('SATISFIED'));
});
