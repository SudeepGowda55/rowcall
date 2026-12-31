/**
 * How fast the prepared samples and API pulls load on the desk. Set by hand against the local in-memory
 * database: the big sample (about 4,000 rows) takes long enough to pull the plug halfway, and the count moves
 * every call. Retune both against the hosted database, where each batch transaction costs several network
 * round trips, so batches take longer and fewer fit in a call.
 */
export const SAMPLE_PACING = {
  /** Rows per batch. Each batch is one MongoDB transaction and one step of the counted wave. */
  batchSize: 50,
  /**
   * How long the desk lets each POST /api/runs/:id/advance call work before it returns, in milliseconds.
   * Shorter means more frequent progress on the page and more calls; the advance rate limit must allow it.
   */
  advanceBudgetMs: 1_000,
} as const;
