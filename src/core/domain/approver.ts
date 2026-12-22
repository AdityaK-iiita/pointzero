export interface OperationalApprover {
  actorId: string;
  active: boolean;
  designatedAt: string;
}

export interface OperationalApproverRegistry {
  approvers: OperationalApprover[];
}