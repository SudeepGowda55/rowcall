/**
 * How fast the prepared samples and API pulls load on the desk. Set by hand against the local in-memory
 * database on a fast laptop: with 4-row batches the big sample (4,003 rows, about 1,000 batch transactions)
 * counts for about 8 seconds in the production build, long enough to pull the plug halfway, and the count
 * moves on every read. The desk reads the real run while each advance call works; it adds no waits of its own.
 * Retune both against the hosted database, where each batch transaction costs several network round trips,
 * so batches take longer and a larger batch size will be needed.
 */
export const SAMPLE_PACING = {
  /** Rows per batch. Each batch is one MongoDB transaction and one step of the counted wave. */
  batchSize: 200,
  /**
   * How long the desk lets each POST /api/runs/:id/advance call work before it returns, in milliseconds.
   * Shorter means more frequent progress on the page and more calls; the advance rate limit must allow it.
   */
  advanceBudgetMs: 1_000,
} as const;
