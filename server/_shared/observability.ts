/**
 * Shared failure logging for RPC handlers.
 *
 * Handlers degrade gracefully (empty payload instead of a 5xx) so a single dead
 * upstream never blanks the whole map. That is intentional, but a degradation
 * that is never logged is indistinguishable from "the world is quiet today":
 * expired API keys and upstream schema changes stay invisible for weeks.
 *
 * Use `logUpstreamFailure` for one source of a multi-source aggregate and
 * `logHandlerFailure` when the RPC as a whole could not produce data.
 */

export function errMsg(err: unknown): string {
  if (err instanceof Error) {
    return err.name && err.name !== 'Error' ? `${err.name}: ${err.message}` : err.message;
  }
  return String(err);
}

/**
 * One upstream of an aggregate failed; the response is still partially useful.
 */
export function logUpstreamFailure(scope: string, source: string, err: unknown): void {
  console.warn(`[${scope}] upstream "${source}" failed:`, errMsg(err));
}

/**
 * The handler could not produce data and is returning a degraded payload.
 */
export function logHandlerFailure(scope: string, err: unknown): void {
  console.error(`[${scope}] handler failed, returning degraded response:`, errMsg(err));
}

/**
 * The handler completed without data because every upstream came back empty or
 * failed. Not an exception, but still a signal worth surfacing.
 */
export function logEmptyResult(scope: string, detail?: string): void {
  console.warn(`[${scope}] no data available${detail ? `: ${detail}` : ''}`);
}
