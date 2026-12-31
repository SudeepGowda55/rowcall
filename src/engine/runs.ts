import { createHash } from "node:crypto";
import { Binary, ObjectId, type Db } from "mongodb";
import {
  collections,
  type FileDoc,
  type LenderDoc,
  type RunDoc,
  type RunStatus,
} from "../db/collections.ts";
import {
  analyze,
  canAccept,
  canConvert,
  optionsAfterDecision,
  profileFor,
  type Analysis,
  type SettledColumns,
} from "./analyze.ts";
import type { AcceptedFormat } from "./drift.ts";
import { Conflict, Invalid, NotFound } from "./errors.ts";
import { FIELD_LABELS, REQUIRED_FIELDS, type Field } from "./fields.ts";
import { assertRoomFor } from "./limits.ts";
import { readFile } from "./read/index.ts";
import { FileRejected, MAX_FILE_BYTES, type ReadResult } from "./read/types.ts";
import type { FormatOptions } from "./rows.ts";

export const DEFAULT_BATCH_SIZE = 250;

export async function findLender(db: Db, workspaceId: string, slug: string): Promise<LenderDoc> {
  const lender = await collections(db).lenders.findOne({ workspaceId, slug });
  if (!lender) throw new NotFound("No such lender.");
  return lender;
}

export async function findRun(db: Db, workspaceId: string, runId: ObjectId): Promise<RunDoc> {
  const run = await collections(db).runs.findOne({ workspaceId, _id: runId });
  if (!run) throw new NotFound("No such run.");
  return run;
}

/** The lender's latest format version, with the profile of the last file read that way. */
export async function lastAccepted(db: Db, workspaceId: string, lenderId: ObjectId): Promise<AcceptedFormat | null> {
  const c = collections(db);
  const format = await c.formats.find({ workspaceId, lenderId }).sort({ version: -1 }).limit(1).next();
  if (!format) return null;
  const lastRun = await c.runs
    .find({ workspaceId, lenderId, formatVersion: { $ne: null } })
    .sort({ createdAt: -1 })
    .limit(1)
    .next();
  if (!lastRun) return null;
  return { version: format.version, columns: format.columns, options: format.options, profile: lastRun.profile };
}

export async function readStoredFile(db: Db, workspaceId: string, fileId: ObjectId): Promise<{ file: FileDoc; read: ReadResult }> {
  const file = await collections(db).files.findOne({ workspaceId, _id: fileId });
  if (!file) throw new NotFound("The file for this run is gone.");
  return { file, read: await readFile(new Uint8Array(file.content.buffer)) };
}

export interface IntakeInput {
  workspaceId: string;
  expiresAt: Date;
  lenderSlug: string;
  fileName: string;
  bytes: Uint8Array;
  batchSize?: number;
  now?: Date;
}

/**
 * Takes in a file: checks the size, notices a file sent before, checks the workspace has room, reads it,
 * matches its columns and compares it with the lender's last accepted format. Nothing is loaded yet.
 * The same file sent twice returns the first run.
 */
export async function intakeFile(db: Db, input: IntakeInput): Promise<{ run: RunDoc; sameFile: boolean }> {
  if (input.bytes.byteLength > MAX_FILE_BYTES) throw new FileRejected("too_large", "The file is larger than 4 MB.");
  const c = collections(db);
  const now = input.now ?? new Date();
  const lender = await findLender(db, input.workspaceId, input.lenderSlug);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");

  const earlier = await c.runs.findOne(
    { workspaceId: input.workspaceId, lenderId: lender._id, sha256, status: { $ne: "rejected" } },
    { sort: { createdAt: 1 } },
  );
  if (earlier) return { run: earlier, sameFile: true };

  await assertRoomFor(db, input.workspaceId, null);
  const read = await readFile(input.bytes);
  await assertRoomFor(db, input.workspaceId, read.rows.length);
  const previous = await lastAccepted(db, input.workspaceId, lender._id);
  const analysis = analyze(read, previous);

  const fileId = new ObjectId();
  await c.files.insertOne({
    _id: fileId,
    workspaceId: input.workspaceId,
    lenderId: lender._id,
    name: input.fileName,
    kind: read.kind,
    sizeBytes: input.bytes.byteLength,
    sha256,
    content: new Binary(Buffer.from(input.bytes)),
    createdAt: now,
    expiresAt: input.expiresAt,
  });

  const run: RunDoc = {
    _id: new ObjectId(),
    workspaceId: input.workspaceId,
    lenderId: lender._id,
    fileId,
    fileName: input.fileName,
    sha256,
    status: analysis.status,
    source: {
      kind: read.kind,
      encoding: read.encoding,
      hadBom: read.hadBom,
      delimiter: read.delimiter,
      titleRows: read.titleRows,
      headerRowNumber: read.headerRowNumber,
      hasTrailer: read.trailer !== null || read.declaredOutstanding !== null,
    },
    columns: analysis.columns,
    changes: analysis.changes,
    mapping: analysis.mapping,
    options: analysis.options,
    profile: analysis.profile,
    previous,
    settled: null,
    decision: null,
    formatVersion: null,
    totalRows: read.rows.length,
    batchSize: input.batchSize ?? DEFAULT_BATCH_SIZE,
    stagedRows: 0,
    checkpoint: 0,
    fence: 0,
    lease: null,
    counts: { added: 0, updated: 0, unchanged: 0, held: 0, duplicate: 0 },
    fileTotal: null,
    reconcile: null,
    timings: {
      waitingSince: analysis.status === "ready" ? null : now,
      waitedMs: 0,
      loadStartedAt: null,
      loadMs: 0,
      batches: 0,
      finishedAt: null,
    },
    createdAt: now,
    updatedAt: now,
    expiresAt: input.expiresAt,
  };
  if (analysis.status === "ready") {
    run.formatVersion = await saveFormatVersion(db, run, analysis, analysis.options, "accepted automatically", now);
    run.profile = profileFor(read, analysis.mapping, analysis.options);
  }
  await c.runs.insertOne(run);
  return { run, sameFile: false };
}

/**
 * Saves the file's format as the lender's next version if it differs from the latest one.
 * Versions are never edited: a changed format is always a new document.
 */
async function saveFormatVersion(
  db: Db,
  run: Pick<RunDoc, "_id" | "workspaceId" | "lenderId" | "expiresAt">,
  analysis: Analysis,
  options: FormatOptions,
  reason: string,
  now: Date,
): Promise<number> {
  const c = collections(db);
  const columns = analysis.columns.map((col) => ({
    position: col.position,
    header: col.header,
    field: col.field,
    signature: col.signature,
  }));
  for (let attempt = 0; attempt < 3; attempt++) {
    const latest = await c.formats.find({ workspaceId: run.workspaceId, lenderId: run.lenderId }).sort({ version: -1 }).limit(1).next();
    if (latest && sameFormat(latest.columns, columns, latest.options, options)) return latest.version;
    const version = (latest?.version ?? 0) + 1;
    try {
      await c.formats.insertOne({
        _id: new ObjectId(),
        workspaceId: run.workspaceId,
        lenderId: run.lenderId,
        version,
        columns,
        options,
        createdByRunId: run._id,
        reason,
        createdAt: now,
        expiresAt: run.expiresAt,
      });
      return version;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  throw new Conflict("Another file saved a format version at the same moment; try again.");
}

function sameFormat(
  a: Array<{ position: number; header: string; field: Field | null }>,
  b: Array<{ position: number; header: string; field: Field | null }>,
  ao: FormatOptions,
  bo: FormatOptions,
): boolean {
  if (a.length !== b.length) return false;
  if (ao.amountUnit !== bo.amountUnit || ao.dateOrder !== bo.dateOrder || ao.paymentSign !== bo.paymentSign) return false;
  return a.every((col, i) => col.header === b[i]!.header && col.field === b[i]!.field && col.position === b[i]!.position);
}

/** A person settles the columns the engine was unsure about. */
export async function settleColumns(
  db: Db,
  workspaceId: string,
  runId: ObjectId,
  answers: SettledColumns,
  now = new Date(),
): Promise<RunDoc> {
  const run = await findRun(db, workspaceId, runId);
  if (run.status !== "waiting_for_person") throw new Conflict("This run is not waiting for a person.");
  const asked = run.columns.filter((c) => c.decision === "person").map((c) => c.position);
  for (const key of Object.keys(answers)) {
    const position = Number(key);
    if (!run.columns.some((c) => c.position === position)) throw new Invalid(`There is no column ${position + 1}.`);
  }
  const missing = asked.filter((p) => !(p in answers));
  if (missing.length > 0) throw new Invalid(`Column ${missing[0]! + 1} still needs an answer.`);
  const chosen = Object.values(answers).filter((f): f is Field => f !== null);
  const repeated = chosen.find((f, i) => chosen.indexOf(f) !== i);
  if (repeated) throw new Invalid(`${FIELD_LABELS[repeated]} was given to two columns.`);

  const { read } = await readStoredFile(db, workspaceId, run.fileId);
  const analysis = analyze(read, run.previous, answers);
  const missingRequired = REQUIRED_FIELDS.filter((f) => analysis.mapping[f] === undefined);
  if (missingRequired.length > 0 && !analysis.changes.some((c) => c.kind === "required_missing")) {
    throw new Invalid(`${FIELD_LABELS[missingRequired[0]!]} still has no column.`);
  }
  const waited = run.timings.waitingSince ? now.getTime() - run.timings.waitingSince.getTime() : 0;
  const status: RunStatus = analysis.status === "stopped" ? "stopped" : "ready";
  const update: Partial<RunDoc> = {
    status,
    settled: answers,
    columns: analysis.columns,
    changes: analysis.changes,
    mapping: analysis.mapping,
    options: analysis.options,
    profile: analysis.profile,
    updatedAt: now,
  };
  if (status === "ready") {
    update.formatVersion = await saveFormatVersion(db, run, analysis, analysis.options, "columns settled by a person", now);
    update.profile = profileFor(read, analysis.mapping, analysis.options);
  }
  const result = await collections(db).runs.findOneAndUpdate(
    { workspaceId, _id: runId, status: "waiting_for_person" },
    {
      $set: {
        ...update,
        "timings.waitingSince": status === "ready" ? null : now,
      },
      $inc: { "timings.waitedMs": waited },
    },
    { returnDocument: "after" },
  );
  if (!result) throw new Conflict("This run changed while you were deciding; reload it.");
  return result;
}

/** A person decides what to do with a run that stopped on a risky change. */
export async function decideRun(
  db: Db,
  workspaceId: string,
  runId: ObjectId,
  action: "accept" | "convert" | "reject",
  now = new Date(),
): Promise<RunDoc> {
  const run = await findRun(db, workspaceId, runId);
  if (run.status !== "stopped") throw new Conflict("This run is not stopped on a change.");
  const waited = run.timings.waitingSince ? now.getTime() - run.timings.waitingSince.getTime() : 0;
  const c = collections(db);

  if (action === "reject") {
    const rejected = await c.runs.findOneAndUpdate(
      { workspaceId, _id: runId, status: "stopped" },
      {
        $set: { status: "rejected", decision: { action, at: now }, "timings.waitingSince": null, "timings.finishedAt": now, updatedAt: now },
        $inc: { "timings.waitedMs": waited },
      },
      { returnDocument: "after" },
    );
    if (!rejected) throw new Conflict("This run changed while you were deciding; reload it.");
    return rejected;
  }
  if (action === "convert" && !canConvert(run.changes)) throw new Invalid("This change cannot be converted; accept or reject it.");
  if (action === "accept" && !canAccept(run.changes)) throw new Invalid("This change cannot be accepted; the file has to be rejected.");

  const { read } = await readStoredFile(db, workspaceId, run.fileId);
  const analysis = analyze(read, run.previous, run.settled);
  const { options, newFormat } = optionsAfterDecision(analysis, action);
  const versionOptions = newFormat ? options : (run.previous?.options ?? options);
  const formatVersion = await saveFormatVersion(
    db,
    run,
    analysis,
    versionOptions,
    action === "accept" ? "risky change accepted as the new format" : "file converted; format kept",
    now,
  );
  const result = await c.runs.findOneAndUpdate(
    { workspaceId, _id: runId, status: "stopped" },
    {
      $set: {
        status: "ready",
        decision: { action, at: now },
        options,
        formatVersion,
        profile: profileFor(read, analysis.mapping, options),
        "timings.waitingSince": null,
        updatedAt: now,
      },
      $inc: { "timings.waitedMs": waited },
    },
    { returnDocument: "after" },
  );
  if (!result) throw new Conflict("This run changed while you were deciding; reload it.");
  return result;
}
