import { describe, expect, it } from 'vitest';

import { requireInstallationIdentity } from '../installation-identity';

describe('requireInstallationIdentity', () => {
  it('accepts and returns a valid installation ARI', () => {
    const installationAri = 'ari:installation:1';

    expect(
      requireInstallationIdentity(installationAri),
    ).toBe(installationAri);
  });

  it('rejects an empty identity', () => {
    expect(() => requireInstallationIdentity('')).toThrow(
      'verified installation identity',
    );
  });

  it('rejects whitespace-only identity', () => {
    expect(() => requireInstallationIdentity('   ')).toThrow(
      'verified installation identity',
    );
  });

  it('rejects malformed installation identities', () => {
    expect(() =>
      requireInstallationIdentity('invalid-installation'),
    ).toThrow('verified installation identity');
  });

  it('rejects non-string identities', () => {
    expect(() => requireInstallationIdentity(null)).toThrow(
      'verified installation identity',
    );

    expect(() => requireInstallationIdentity(undefined)).toThrow(
      'verified installation identity',
    );

    expect(() => requireInstallationIdentity(123)).toThrow(
      'verified installation identity',
    );
  });
});