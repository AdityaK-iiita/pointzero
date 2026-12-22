import { isOperationalApprover } from '../../db/operational-approver-repository';

export async function requireOperationalApprover(
  actorId: string,
  installationAri: string,
): Promise<void> {
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required.');
  }

  if (!installationAri || !installationAri.startsWith('ari:')) {
    throw new Error('Unauthorized: a verified installation identity is required.');
  }

  if (!(await isOperationalApprover(installationAri, actorId))) {
    throw new Error(
      'Unauthorized: only designated operational approvers can perform this action.',
    );
  }
}