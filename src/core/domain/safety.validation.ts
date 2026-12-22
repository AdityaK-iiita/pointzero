import { SafetyCheck, SafetyRequirement, SafetyRequirementCategory } from './safety';

export interface SafetyValidationIssue {
  code: string;
  field: string;
  message: string;
}

const categories: SafetyRequirementCategory[] = [
  'BACKUP', 'REDUNDANCY', 'AUTHORIZATION', 'PREFLIGHT',
  'MONITORING', 'CHANGE_CONTROL', 'CUSTOM',
];

const statuses = ['SATISFIED', 'VIOLATED', 'UNKNOWN', 'NOT_APPLICABLE'];

export function validateSafetyRequirement(requirement: SafetyRequirement): SafetyValidationIssue[] {
  const issues: SafetyValidationIssue[] = [];

  if (!requirement.id.trim()) issues.push({ code: 'MISSING_SAFETY_REQUIREMENT_ID', field: 'id', message: 'Requirement ID is required.' });
  if (!requirement.operationId.trim()) issues.push({ code: 'MISSING_OPERATION_ID', field: 'operationId', message: 'Operation ID is required.' });
  if (!requirement.name.trim()) issues.push({ code: 'MISSING_SAFETY_REQUIREMENT_NAME', field: 'name', message: 'Requirement name is required.' });
  if (!requirement.description.trim()) issues.push({ code: 'MISSING_SAFETY_REQUIREMENT_DESCRIPTION', field: 'description', message: 'Requirement description is required.' });
  if (!categories.includes(requirement.category)) issues.push({ code: 'INVALID_SAFETY_CATEGORY', field: 'category', message: 'Safety requirement category is invalid.' });

  return issues;
}

export function validateSafetyCheck(check: SafetyCheck): SafetyValidationIssue[] {
  const issues: SafetyValidationIssue[] = [];

  if (!check.id.trim()) issues.push({ code: 'MISSING_SAFETY_CHECK_ID', field: 'id', message: 'Safety check ID is required.' });
  if (!check.requirementId.trim()) issues.push({ code: 'MISSING_SAFETY_CHECK_REQUIREMENT', field: 'requirementId', message: 'Safety check must reference a requirement.' });
  if (!statuses.includes(check.status)) issues.push({ code: 'INVALID_SAFETY_CHECK_STATUS', field: 'status', message: 'Safety check status is invalid.' });
  if (!check.explanation.trim()) issues.push({ code: 'MISSING_SAFETY_CHECK_EXPLANATION', field: 'explanation', message: 'Safety check explanation is required.' });
  if (check.evidenceObservationIds.some(id => !id.trim())) issues.push({ code: 'EMPTY_SAFETY_EVIDENCE_ID', field: 'evidenceObservationIds', message: 'Evidence IDs cannot be empty.' });
  if (new Set(check.evidenceObservationIds).size !== check.evidenceObservationIds.length) issues.push({ code: 'DUPLICATE_SAFETY_EVIDENCE', field: 'evidenceObservationIds', message: 'Evidence IDs must be unique.' });
  if (check.requiredClaimAssessmentIds.some(id => !id.trim())) {
  issues.push({
    code: 'EMPTY_REQUIRED_CLAIM_ASSESSMENT_ID',
    field: 'requiredClaimAssessmentIds',
    message: 'Required claim assessment IDs cannot be empty.',
  });
}

if (new Set(check.requiredClaimAssessmentIds).size !== check.requiredClaimAssessmentIds.length) {
  issues.push({
    code: 'DUPLICATE_REQUIRED_CLAIM_ASSESSMENT_ID',
    field: 'requiredClaimAssessmentIds',
    message: 'Required claim assessment IDs must be unique.',
  });
}

  return issues;
}

export function validateSafetyRegistry(requirements: SafetyRequirement[], checks: SafetyCheck[]): SafetyValidationIssue[] {
  const issues: SafetyValidationIssue[] = [];
  const requirementIds = new Set<string>();
  const checkIds = new Set<string>();
  const checkedRequirements = new Set<string>();

  for (const requirement of requirements) {
    issues.push(...validateSafetyRequirement(requirement));
    if (requirementIds.has(requirement.id)) issues.push({ code: 'DUPLICATE_SAFETY_REQUIREMENT_ID', field: 'id', message: 'Safety requirement IDs must be unique.' });
    requirementIds.add(requirement.id);
  }

  for (const check of checks) {
    issues.push(...validateSafetyCheck(check));
    if (checkIds.has(check.id)) issues.push({ code: 'DUPLICATE_SAFETY_CHECK_ID', field: 'id', message: 'Safety check IDs must be unique.' });
    checkIds.add(check.id);

    if (!requirementIds.has(check.requirementId)) issues.push({ code: 'UNKNOWN_SAFETY_REQUIREMENT', field: 'requirementId', message: 'Safety check references an unknown requirement.' });
    if (checkedRequirements.has(check.requirementId)) issues.push({ code: 'DUPLICATE_REQUIREMENT_CHECK', field: 'requirementId', message: 'A requirement can have only one check per evaluation.' });
    checkedRequirements.add(check.requirementId);
  }

  return issues;
}