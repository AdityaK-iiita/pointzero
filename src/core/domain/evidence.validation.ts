import { EvidenceSource, Observation } from './evidence';

export interface EvidenceValidationIssue {
  code: string;
  field: string;
  message: string;
}

export function validateEvidenceSource(source: EvidenceSource): EvidenceValidationIssue[] {
  const issues: EvidenceValidationIssue[] = [];

  if (!source.id.trim()) issues.push({ code: 'MISSING_EVIDENCE_SOURCE_ID', field: 'id', message: 'Evidence source ID is required.' });
  if (!source.name.trim()) issues.push({ code: 'MISSING_EVIDENCE_SOURCE_NAME', field: 'name', message: 'Evidence source name is required.' });

  return issues;
}

export function validateObservation(observation: Observation): EvidenceValidationIssue[] {
  const issues: EvidenceValidationIssue[] = [];

  if (!observation.id.trim()) issues.push({ code: 'MISSING_OBSERVATION_ID', field: 'id', message: 'Observation ID is required.' });
  if (!observation.sourceId.trim()) issues.push({ code: 'MISSING_OBSERVATION_SOURCE', field: 'sourceId', message: 'Observation source ID is required.' });
  if (!observation.operationId.trim()) issues.push({ code: 'MISSING_OBSERVATION_OPERATION', field: 'operationId', message: 'Observation operation ID is required.' });
  if (!observation.subject.trim()) issues.push({ code: 'MISSING_OBSERVATION_SUBJECT', field: 'subject', message: 'Observation subject is required.' });
  if (!observation.reference.entityId.trim()) issues.push({ code: 'MISSING_EVIDENCE_REFERENCE', field: 'reference.entityId', message: 'Evidence reference entity ID is required.' });

  const observedAt = Date.parse(observation.observedAt);
  const recordedAt = Date.parse(observation.recordedAt);

  if (!Number.isFinite(observedAt)) issues.push({ code: 'INVALID_OBSERVATION_TIME', field: 'observedAt', message: 'Observation time must be a valid date.' });
  if (!Number.isFinite(recordedAt)) issues.push({ code: 'INVALID_RECORDING_TIME', field: 'recordedAt', message: 'Recording time must be a valid date.' });
  if (Number.isFinite(observedAt) && Number.isFinite(recordedAt) && recordedAt < observedAt) issues.push({ code: 'RECORDING_BEFORE_OBSERVATION', field: 'recordedAt', message: 'An observation cannot be recorded before it was observed.' });

  if (observation.supersedesObservationId !== null && !observation.supersedesObservationId.trim()) issues.push({ code: 'INVALID_SUPERSEDED_OBSERVATION_ID', field: 'supersedesObservationId', message: 'Superseded observation ID cannot be empty.' });

  if (observation.value.type === 'NUMBER') {
    if (!Number.isFinite(observation.value.value)) issues.push({ code: 'INVALID_OBSERVATION_NUMBER', field: 'value.value', message: 'Numeric observation must be finite.' });
  }

  if (observation.value.type === 'STRING' && !observation.value.value.trim()) issues.push({ code: 'EMPTY_OBSERVATION_VALUE', field: 'value.value', message: 'String observation value cannot be empty.' });
  if (observation.value.type === 'UNKNOWN' && !observation.value.reason.trim()) issues.push({ code: 'MISSING_UNKNOWN_REASON', field: 'value.reason', message: 'Unknown observation value requires a reason.' });
  if (observation.value.type === 'NUMBER' && observation.value.unit !== null && !observation.value.unit.trim()) issues.push({ code: 'INVALID_OBSERVATION_UNIT', field: 'value.unit', message: 'Observation unit cannot be empty.' });

  return issues;
}


export function validateEvidenceRegistry(sources: EvidenceSource[], observations: Observation[]): EvidenceValidationIssue[] {
  const issues: EvidenceValidationIssue[] = [];
  const sourceIds = new Set(sources.map(source => source.id));
  const observationById = new Map<string, Observation>();

  for (const source of sources) {
    issues.push(...validateEvidenceSource(source));
  }

  for (const observation of observations) {
    issues.push(...validateObservation(observation));
    if (observationById.has(observation.id)) {
      issues.push({ code: 'DUPLICATE_OBSERVATION_ID', field: 'observations', message: 'Observation IDs must be unique.' });
    } else {
      observationById.set(observation.id, observation);
    }

    if (!sourceIds.has(observation.sourceId)) {
      issues.push({ code: 'UNKNOWN_EVIDENCE_SOURCE', field: 'sourceId', message: 'Observation references an unknown evidence source.' });
    }
  }

  for (const observation of observations) {
    const previousId = observation.supersedesObservationId;
    if (previousId === null) continue;

    if (previousId === observation.id) {
      issues.push({ code: 'OBSERVATION_SUPERSEDES_ITSELF', field: 'supersedesObservationId', message: 'An observation cannot supersede itself.' });
      continue;
    }

    const previous = observationById.get(previousId);
    if (!previous) {
      issues.push({ code: 'UNKNOWN_SUPERSEDED_OBSERVATION', field: 'supersedesObservationId', message: 'Superseded observation does not exist.' });
      continue;
    }

    if (previous.operationId !== observation.operationId) {
      issues.push({ code: 'CROSS_OPERATION_SUPERSESSION', field: 'supersedesObservationId', message: 'An observation can only supersede an observation from the same operation.' });
    }
  }

    const successorByPreviousId = new Map<string, Observation>();

  for (const observation of observations) {
    const previousId = observation.supersedesObservationId;
    if (previousId === null) continue;

    const previous = observationById.get(previousId);
    if (!previous) continue;

    const existingSuccessor = successorByPreviousId.get(previousId);

    if (existingSuccessor && existingSuccessor.id !== observation.id) {
      issues.push({
        code: 'BRANCHED_OBSERVATION_SUPERSESSION',
        field: 'supersedesObservationId',
        message: 'An observation can have only one direct successor.',
      });
    } else {
      successorByPreviousId.set(previousId, observation);
    }

    if (
      previous.subject !== observation.subject ||
      previous.reference.entityType !== observation.reference.entityType ||
      previous.reference.entityId !== observation.reference.entityId
    ) {
      issues.push({
        code: 'SUPERSESSION_TARGET_MISMATCH',
        field: 'supersedesObservationId',
        message: 'Superseding observations must refer to the same subject and entity.',
      });
    }
  }

  for (const observation of observations) {
    const visited = new Set<string>();
    let current: Observation | undefined = observation;

    while (current?.supersedesObservationId !== null && current) {
      if (visited.has(current.id)) {
        issues.push({
          code: 'OBSERVATION_SUPERSESSION_CYCLE',
          field: 'supersedesObservationId',
          message: 'Observation supersession relationships cannot contain cycles.',
        });
        break;
      }

      visited.add(current.id);
      current = observationById.get(current.supersedesObservationId);
    }
  }

  return issues;
}
