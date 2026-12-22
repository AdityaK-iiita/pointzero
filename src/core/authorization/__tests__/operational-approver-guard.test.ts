
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockIsOperationalApprover = vi.fn();

vi.mock('../../../db/operational-approver-repository', () => ({
  isOperationalApprover: (...args: unknown[]) =>
    mockIsOperationalApprover(...args),
}));

import { requireOperationalApprover } from '../operational-approver-guard';

const INSTALLATION = 'ari:installation:1';

describe('requireOperationalApprover', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows an active designated approver in the specified installation', async () => {
    mockIsOperationalApprover.mockResolvedValue(true);

    await expect(
      requireOperationalApprover('approver-1', INSTALLATION),
    ).resolves.toBeUndefined();

    expect(mockIsOperationalApprover).toHaveBeenCalledWith(
      INSTALLATION,
      'approver-1',
    );
  });

  it('rejects an ordinary user', async () => {
    mockIsOperationalApprover.mockResolvedValue(false);

    await expect(
      requireOperationalApprover('user-1', INSTALLATION),
    ).rejects.toThrow('only designated operational approvers');
  });

  it('rejects a missing identity without querying the registry', async () => {
    await expect(
      requireOperationalApprover('', INSTALLATION),
    ).rejects.toThrow('verified user identity');

    expect(mockIsOperationalApprover).not.toHaveBeenCalled();
  });

  it('rejects an unknown actor without querying the registry', async () => {
    await expect(
      requireOperationalApprover('unknown-actor', INSTALLATION),
    ).rejects.toThrow('verified user identity');

    expect(mockIsOperationalApprover).not.toHaveBeenCalled();
  });

  it('rejects a missing or invalid installation without querying the registry', async () => {
    await expect(
      requireOperationalApprover('approver-1', ''),
    ).rejects.toThrow('verified installation identity');

    await expect(
      requireOperationalApprover('approver-1', 'invalid-installation'),
    ).rejects.toThrow('verified installation identity');

    expect(mockIsOperationalApprover).not.toHaveBeenCalled();
  });

  it('propagates registry failures instead of granting access', async () => {
    mockIsOperationalApprover.mockRejectedValue(
      new Error('Database unavailable'),
    );

    await expect(
      requireOperationalApprover('approver-1', INSTALLATION),
    ).rejects.toThrow('Database unavailable');
  });
});
