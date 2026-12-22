import { OperationalApproverRegistry } from './approver';

export interface ApproverValidationIssue {
  code: string;
  field: string;
  message: string;
}

export function validateOperationalApproverRegistry(
  registry: OperationalApproverRegistry,
): ApproverValidationIssue[] {
  const issues: ApproverValidationIssue[] = [];
  const actorIds = new Set<string>();

  registry.approvers.forEach((approver, index) => {
    const field = `approvers[${index}]`;

    if (!approver.actorId.trim() || approver.actorId === 'unknown-actor') {
      issues.push({
        code: 'INVALID_APPROVER_IDENTITY',
        field: `${field}.actorId`,
        message: 'A known approver identity is required.',
      });
    }

    if (actorIds.has(approver.actorId)) {
      issues.push({
        code: 'DUPLICATE_APPROVER_IDENTITY',
        field: `${field}.actorId`,
        message: 'Approver identities must be unique.',
      });
    }

    actorIds.add(approver.actorId);

    if (typeof approver.active !== 'boolean') {
      issues.push({
        code: 'INVALID_APPROVER_STATUS',
        field: `${field}.active`,
        message: 'Approver active status must be boolean.',
      });
    }

    if (!Number.isFinite(Date.parse(approver.designatedAt))) {
      issues.push({
        code: 'INVALID_APPROVER_DESIGNATION_TIME',
        field: `${field}.designatedAt`,
        message: 'Approver designation timestamp must be valid.',
      });
    }
  });

  return issues;
}