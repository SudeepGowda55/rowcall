/**
 * How fast the prepared samples and API pulls load on the desk. Set by measuring the live site on
 * 1 January 2027, on MongoDB's free shared cluster in the same region as the server: every row writes about
 * four records, and the cluster takes roughly 150 to 330 records a second. So the big sample is about 400 rows
 * and each batch 30: long enough to pull the plug halfway, short enough to wait for. The desk reads the real
 * run while each advance call works; it adds no waits of its own. On a laptop's own database this is much faster.
 */
export const SAMPLE_PACING = {
  /** Rows per batch. Each batch is one MongoDB transaction and one step of the counted wave. */
  batchSize: 30,
  /**
   * How long the desk lets each POST /api/runs/:id/advance call work before it returns, in milliseconds.
   * Shorter means more frequent progress on the page and more calls; the advance rate limit must allow it.
   */
  advanceBudgetMs: 1_000,
} as const;
