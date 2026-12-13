import { invoke as forgeInvoke } from '@forge/bridge';

export async function invoke<T = unknown>(
  functionKey: string,
  payload?: Record<string, any>
): Promise<T> {
  const res = await forgeInvoke<T>(functionKey, payload);
  if (res && typeof res === 'object' && 'body' in res && 'metadata' in res) {
    return (res as unknown as { body: T }).body;
  }
  return res as T;
}