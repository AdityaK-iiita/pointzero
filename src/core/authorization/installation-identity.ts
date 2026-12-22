export function requireInstallationIdentity(
  installationAri: unknown,
): string {
  if (
    typeof installationAri !== 'string' ||
    !installationAri.trim() ||
    !installationAri.startsWith('ari:')
  ) {
    throw new Error(
      'A verified installation identity is required.',
    );
  }

  return installationAri;
}