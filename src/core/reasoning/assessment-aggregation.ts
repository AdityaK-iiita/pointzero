import { AssessmentStatus } from '../domain/assessment';

export function aggregateAssessmentStatus(statuses: AssessmentStatus[]): AssessmentStatus {
  if (statuses.length === 0) return 'UNKNOWN';
  if (statuses.includes('VIOLATED')) return 'VIOLATED';
  if (statuses.includes('UNKNOWN')) return 'UNKNOWN';
  if (statuses.every(status => status === 'NOT_APPLICABLE')) return 'NOT_APPLICABLE';
  return 'SATISFIED';
}
