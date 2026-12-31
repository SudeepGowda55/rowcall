import type { Binary, Collection, Db, ObjectId } from "mongodb";
import type { SettledColumns } from "../engine/analyze.ts";
import type { AcceptedFormat, Change, FileProfile } from "../engine/drift.ts";
import type { Account } from "../engine/fields.ts";
import type { ColumnMatch, KnownColumn } from "../engine/match/match.ts";
import type { ApiPage } from "../engine/read/json.ts";
import type { SourceKind } from "../engine/read/types.ts";
import type { Cells, DuplicateMark, FormatOptions, Mapping, Outcome, Problem, Repair } from "../engine/rows.ts";

/**
 * Every document carries the visitor's workspaceId and an expiresAt copied from the workspace,
 * so a TTL index on each collection removes all of a workspace's data after 24 hours.
 */
interface Scoped {
  workspaceId: string;
  expiresAt: Date;
}

export interface WorkspaceDoc {
  _id: string;
  createdAt: Date;
  expiresAt: Date;
}

export interface LenderDoc extends Scoped {
  _id: ObjectId;
  slug: string;
  name: string;
  /** The hour (UTC) the lender's file usually arrives. Synthetic setting. */
  usualHourUtc: number;
  /** The run currently loading for this lender, so two files never load into the same accounts at once. */
  loadingRunId: ObjectId | null;
  createdAt: Date;
}

export interface FormatDoc extends Scoped {
  _id: ObjectId;
  lenderId: ObjectId;
  version: number;
  columns: KnownColumn[];
  options: FormatOptions;
  createdByRunId: ObjectId;
  reason: string;
  createdAt: Date;
}

export interface FileDoc extends Scoped {
  _id: ObjectId;
  lenderId: ObjectId;
  name: string;
  kind: SourceKind;
  sizeBytes: number;
  sha256: string;
  /** Kept so staging can be redone after a crash without the visitor sending the file again. */
  content: Binary;
  createdAt: Date;
}

export const ACTIVE_STATUSES = ["ready", "staging", "loading", "reconciling"] as const;
export const FINISHED_STATUSES = ["closed", "does_not_add_up"] as const;

export type RunStatus =
  | "waiting_for_person"
  | "stopped"
  | (typeof ACTIVE_STATUSES)[number]
  | (typeof FINISHED_STATUSES)[number]
  | "rejected";

export interface RowCounts {
  added: number;
  updated: number;
  unchanged: number;
  held: number;
  duplicate: number;
}

export interface FileTotal {
  source: "trailer" | "declared" | "rows";
  fils: number;
  /** Rows whose outstanding cell could not be read and so are not in a total computed from the rows. */
  unreadableRows: number;
}

export interface ReconcileResult {
  addsUp: boolean;
  rows: {
    inFile: number;
    staged: number;
    added: number;
    updated: number;
    unchanged: number;
    heldBack: number;
    duplicates: number;
    accountedFor: number;
    difference: number;
  };
  /** fileTotal = loaded + heldBack + duplicates - corrections, to the fils; difference is what is left over. */
  money: {
    source: FileTotal["source"];
    fileTotal: number;
    loaded: number;
    heldBack: number;
    duplicates: number;
    /**
     * How far people's fixes moved the total away from what the file said. A fixed amount whose cell could
     * not be read counts in full when the total was summed from the rows (the sum never had it), and not at
     * all when the total was stated by a trailer row or the lender's API (the stated total already had it).
     */
    corrections: number;
    /** Fixed rows whose amount counts as a correction (a non-zero one). */
    correctedRows: number;
    difference: number;
    heldWithoutAmount: number;
  };
  /** True when the loader's own running counts match the aggregation. */
  countsAgree: boolean;
  sentence: string;
  at: Date;
}

export interface RunDoc extends Scoped {
  _id: ObjectId;
  lenderId: ObjectId;
  fileId: ObjectId;
  fileName: string;
  sha256: string;
  status: RunStatus;
  source: {
    kind: SourceKind;
    encoding: string | null;
    hadBom: boolean;
    delimiter: string | null;
    titleRows: number;
    headerRowNumber: number;
    hasTrailer: boolean;
  };
  columns: ColumnMatch[];
  changes: Change[];
  mapping: Mapping;
  options: FormatOptions;
  profile: FileProfile;
  /** The lender's accepted format this file was compared with, as it was at the time. */
  previous: AcceptedFormat | null;
  settled: SettledColumns | null;
  decision: { action: "accept" | "convert" | "reject"; at: Date } | null;
  formatVersion: number | null;
  totalRows: number;
  batchSize: number;
  stagedRows: number;
  checkpoint: number;
  /** Fencing token: raised every time a worker takes the lease. */
  fence: number;
  lease: { owner: string; expiresAt: Date } | null;
  counts: RowCounts;
  fileTotal: FileTotal | null;
  reconcile: ReconcileResult | null;
  timings: {
    waitingSince: Date | null;
    waitedMs: number;
    loadStartedAt: Date | null;
    loadMs: number;
    batches: number;
    finishedAt: Date | null;
  };
  createdAt: Date;
  updatedAt: Date;
}

export interface StagedRowDoc extends Scoped {
  _id: ObjectId;
  runId: ObjectId;
  fileId: ObjectId;
  rowNumber: number;
  /** 0-based position in the file, used to cut batches. */
  seq: number;
  cells: string[];
  dup: DuplicateMark | null;
}

export interface OutcomeDoc extends Scoped {
  _id: ObjectId;
  runId: ObjectId;
  fileId: ObjectId;
  lenderId: ObjectId;
  rowNumber: number;
  seq: number;
  outcome: Outcome;
  accountRef: string | null;
  /**
   * Outstanding balance of the row in fils as it stands: what was loaded, or what the file said for a held-back
   * row. A person's fix changes it. Null while it cannot be read.
   */
  amountFils: number | null;
  /** Outstanding balance as the file wrote it, in fils; null when the cell could not be read. A fix never changes it. */
  fileAmountFils: number | null;
  reason: string | null;
  problems: Problem[];
  repairs: Repair[];
  fixedCells: Cells | null;
  history: Array<{ outcome: Outcome; reason: string | null; at: Date }>;
  at: Date;
}

export interface AccountDoc extends Scoped, Account {
  _id: ObjectId;
  lenderId: ObjectId;
  version: number;
  lastRunId: ObjectId;
  /** When the run that last wrote this account was created, so an older file cannot overwrite newer data. */
  lastRunAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface AccountChangeDoc extends Scoped {
  _id: ObjectId;
  lenderId: ObjectId;
  accountRef: string;
  runId: ObjectId;
  rowNumber: number;
  kind: "added" | "updated";
  before: Partial<Account> | null;
  after: Partial<Account>;
  at: Date;
}

export interface PullDoc extends Scoped {
  _id: ObjectId;
  lenderId: ObjectId;
  seed: number;
  variant: string;
  nextPage: number;
  totalPages: number | null;
  status: "pulling" | "done";
  retries: number;
  pausedBecause: string | null;
  runId: ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PullPageDoc extends Scoped {
  _id: ObjectId;
  pullId: ObjectId;
  page: number;
  data: ApiPage;
}

export interface RateLimitDoc {
  _id: string;
  count: number;
  expiresAt: Date;
}

export interface Collections {
  workspaces: Collection<WorkspaceDoc>;
  lenders: Collection<LenderDoc>;
  formats: Collection<FormatDoc>;
  files: Collection<FileDoc>;
  runs: Collection<RunDoc>;
  stagedRows: Collection<StagedRowDoc>;
  outcomes: Collection<OutcomeDoc>;
  accounts: Collection<AccountDoc>;
  accountChanges: Collection<AccountChangeDoc>;
  pulls: Collection<PullDoc>;
  pullPages: Collection<PullPageDoc>;
  rateLimits: Collection<RateLimitDoc>;
}

export function collections(db: Db): Collections {
  return {
    workspaces: db.collection<WorkspaceDoc>("workspaces"),
    lenders: db.collection<LenderDoc>("lenders"),
    formats: db.collection<FormatDoc>("formats"),
    files: db.collection<FileDoc>("files"),
    runs: db.collection<RunDoc>("runs"),
    stagedRows: db.collection<StagedRowDoc>("staged_rows"),
    outcomes: db.collection<OutcomeDoc>("row_outcomes"),
    accounts: db.collection<AccountDoc>("accounts"),
    accountChanges: db.collection<AccountChangeDoc>("account_changes"),
    pulls: db.collection<PullDoc>("pulls"),
    pullPages: db.collection<PullPageDoc>("pull_pages"),
    rateLimits: db.collection<RateLimitDoc>("rate_limits"),
  };
}

