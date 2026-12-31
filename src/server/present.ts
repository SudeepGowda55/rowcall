import type { AccountChangeDoc, AccountDoc, FormatDoc, LenderDoc, OutcomeDoc, PullDoc, RunDoc } from "../db/collections.ts";
import { canAccept, canConvert } from "../engine/analyze.ts";
import { FIELD_LABELS, PERSONAL_FIELDS, type Account, type Field } from "../engine/fields.ts";
import { maskField, maskRawCell } from "../engine/mask.ts";
import { formatFils } from "../engine/values/money.ts";

/**
 * Everything that leaves the API goes through here. Names, phones and national IDs are masked;
 * money is sent as integer fils with a display string beside it.
 */

const money = (fils: number | null) => (fils === null ? null : { fils, text: formatFils(fils) });

function maskAccount(a: Partial<Account> | null): Record<string, unknown> | null {
  if (!a) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) {
    out[k] = PERSONAL_FIELDS.includes(k as Field) && typeof v === "string" ? maskField(k as Field, v) : v;
  }
  return out;
}

export function statusSentence(run: RunDoc): string {
  switch (run.status) {
    case "waiting_for_person": {
      const n = run.columns.filter((c) => c.decision === "person").length;
      return `Waiting for a person to settle ${n} ${n === 1 ? "column" : "columns"}.`;
    }
    case "stopped":
      return run.changes.find((c) => c.risky)?.sentence ?? "Stopped on a risky change.";
    case "ready":
      return "Ready to load.";
    case "staging":
      return `Reading rows in: ${run.stagedRows} of ${run.totalRows}.`;
    case "loading":
      return `Counting rows: ${run.checkpoint} of ${run.totalRows}.`;
    case "reconciling":
      return "Checking that every row and every fils is accounted for.";
    case "closed":
    case "does_not_add_up":
      return run.reconcile?.sentence ?? "Finished.";
    case "rejected":
      return "Rejected. Nothing from this file was loaded.";
  }
}

export function presentRun(run: RunDoc, lender: Pick<LenderDoc, "slug" | "name">, now = Date.now()) {
  const leaseLeft = run.lease ? run.lease.expiresAt.getTime() - now : 0;
  return {
    id: run._id.toHexString(),
    lender: { slug: lender.slug, name: lender.name },
    fileName: run.fileName,
    status: run.status,
    sentence: statusSentence(run),
    source: run.source,
    totalRows: run.totalRows,
    stagedRows: run.stagedRows,
    checkpoint: run.checkpoint,
    batchSize: run.batchSize,
    counts: run.counts,
    columns: run.columns.map((c) => ({
      position: c.position,
      header: c.header,
      field: c.field,
      fieldLabel: c.field ? FIELD_LABELS[c.field] : null,
      decision: c.decision,
      score: c.score,
      because: c.because,
      candidates: c.candidates.map((x) => ({ field: x.field, label: FIELD_LABELS[x.field], score: x.score })),
      samples: c.samples,
    })),
    changes: run.changes.map((ch) => ({ kind: ch.kind, risky: ch.risky, sentence: ch.sentence, examples: ch.examples, actions: ch.actions })),
    actions: {
      settleColumns: run.status === "waiting_for_person",
      accept: run.status === "stopped" && canAccept(run.changes),
      convert: run.status === "stopped" && canConvert(run.changes),
      reject: run.status === "stopped",
      advance: ["ready", "staging", "loading", "reconciling"].includes(run.status),
      fixRows: (run.status === "closed" || run.status === "does_not_add_up") && run.counts.held > 0,
    },
    reading: run.options,
    formatVersion: run.formatVersion,
    comparedWithVersion: run.previous?.version ?? null,
    decision: run.decision,
    fileTotal: run.fileTotal ? { source: run.fileTotal.source, ...money(run.fileTotal.fils)!, unreadableRows: run.fileTotal.unreadableRows } : null,
    reconcile: run.reconcile,
    lease: run.lease && leaseLeft > 0 ? { held: true, expiresInMs: leaseLeft } : { held: false, expiresInMs: 0 },
    timings: run.timings,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  };
}

export function presentOutcome(o: OutcomeDoc) {
  return {
    rowNumber: o.rowNumber,
    /** Position in the file's data rows, from 0; the desk's seat map draws one seat per position. */
    seq: o.seq,
    outcome: o.outcome,
    accountRef: o.accountRef,
    outstanding: money(o.amountFils),
    fileOutstanding: money(o.fileAmountFils ?? null),
    reason: o.reason,
    problems: o.problems.map((p) => ({
      field: p.field,
      fieldLabel: p.field ? FIELD_LABELS[p.field] : null,
      reason: p.reason,
      rawCell: p.field && PERSONAL_FIELDS.includes(p.field) ? maskRawCell(p.field, p.rawCell) : p.rawCell,
    })),
    repairs: o.repairs.map((r) => ({ field: r.field, fieldLabel: FIELD_LABELS[r.field], note: r.note })),
    fixed: o.fixedCells ? Object.keys(o.fixedCells) : null,
    history: o.history,
  };
}

export function presentAccount(a: AccountDoc) {
  return {
    accountRef: a.accountRef,
    borrowerName: a.borrowerName ? maskField("borrowerName", a.borrowerName) : null,
    phone: a.phone ? maskField("phone", a.phone) : null,
    nationalId: a.nationalId ? maskField("nationalId", a.nationalId) : null,
    product: a.product,
    openingBalance: money(a.openingBalance),
    chargesAdded: money(a.chargesAdded),
    paymentsReceived: money(a.paymentsReceived),
    outstandingBalance: money(a.outstandingBalance),
    dueDate: a.dueDate,
    daysPastDue: a.daysPastDue,
    status: a.status,
    version: a.version,
    lastRunId: a.lastRunId.toHexString(),
    updatedAt: a.updatedAt,
  };
}

export function presentChange(c: AccountChangeDoc) {
  return {
    runId: c.runId.toHexString(),
    rowNumber: c.rowNumber,
    kind: c.kind,
    before: maskAccount(c.before),
    after: maskAccount(c.after),
    at: c.at,
  };
}

export function presentFormat(f: FormatDoc) {
  return {
    version: f.version,
    reason: f.reason,
    createdAt: f.createdAt,
    createdByRunId: f.createdByRunId.toHexString(),
    reading: f.options,
    columns: f.columns.map((c) => ({ position: c.position, header: c.header, field: c.field })),
  };
}

export function presentPull(p: PullDoc) {
  return {
    id: p._id.toHexString(),
    status: p.status,
    nextPage: p.nextPage,
    totalPages: p.totalPages,
    retries: p.retries,
    pausedBecause: p.pausedBecause,
    runId: p.runId?.toHexString() ?? null,
  };
}
