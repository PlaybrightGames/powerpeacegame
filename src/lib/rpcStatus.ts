/**
 * Classify the text payload returned by the game's Postgres RPCs.
 *
 * Several server functions (e.g. `interval_update`) return a *string* whose first
 * token is a severity marker rather than throwing on non-fatal outcomes:
 *   - "SUCCESS"                     — normal completion (interval advanced)
 *   - "SUCCESS: Game Paused"        — completed with an informational detail
 *   - "NOTICE: Game is currently paused." — benign no-op, not a failure
 *   - "CRITICAL ERROR: ..."         — a real failure
 *
 * The admin panel previously compared the payload to the exact string 'SUCCESS',
 * so any decorated success ("SUCCESS: Game Paused") fell through and was shown in
 * the red error banner. This classifier keys off the severity *prefix* instead,
 * so only genuine failures surface as errors. Pure + no deps → unit-testable.
 */

export type RpcSeverity = 'success' | 'notice' | 'error';

export function classifyRpcMessage(data: unknown): RpcSeverity {
  // No payload (null/undefined/empty) means the call completed with nothing to
  // report — treat as success.
  if (typeof data !== 'string' || data.length === 0) return 'success';
  if (data.startsWith('SUCCESS')) return 'success';
  if (data.startsWith('NOTICE')) return 'notice';
  return 'error';
}
