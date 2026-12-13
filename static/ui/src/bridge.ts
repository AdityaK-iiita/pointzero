import { invoke as forgeInvoke } from '@forge/bridge';

const CLIENT_INVOKE_TIMEOUT_MS = 32_000;

function extractErrorMessage(err: unknown, functionKey: string): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  if (err && typeof err === 'object') {
    const rec = err as { message?: unknown; error?: unknown; cause?: unknown };
    if (typeof rec.message === 'string' && rec.message.trim()) return rec.message;
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error;
    if (rec.cause) return extractErrorMessage(rec.cause, functionKey);
  }
  if (typeof err === 'string' && err.trim()) return err;
  return `PointZero resolver "${functionKey}" failed unexpectedly.`;
}

export async function invoke<T = unknown>(
  functionKey: string,
  payload?: Record<string, any>
): Promise<T> {
  let timeoutId: number | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timeoutId = window.setTimeout(() => {
      reject(
        new Error(
          `Request "${functionKey}" timed out after ${Math.round(
            CLIENT_INVOKE_TIMEOUT_MS / 1000
          )}s. Check Jira connectivity and refresh.`
        )
      );
    }, CLIENT_INVOKE_TIMEOUT_MS);
  });

  try {
    const res = await Promise.race([
      forgeInvoke<T>(functionKey, payload),
      timeoutPromise,
    ]);
    if (res && typeof res === 'object' && 'body' in res && 'metadata' in res) {
      return (res as unknown as { body: T }).body;
    }
    return res as T;
  } catch (err) {
    throw new Error(extractErrorMessage(err, functionKey));
  } finally {
    if (timeoutId !== undefined) {
      window.clearTimeout(timeoutId);
    }
  }
}
