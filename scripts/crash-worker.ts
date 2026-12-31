/**
 * A loader worker run as its own process by scripts/crash.ts. It works on one run until it is done,
 * and kills itself with SIGKILL when it reaches the requested point, or pauses there when told to.
 */
import { MongoClient, ObjectId } from "mongodb";
import { advanceRun, type HookPoint } from "../src/engine/load.ts";

interface Job {
  uri: string;
  dbName: string;
  workspaceId: string;
  runId: string;
  leaseMs: number;
  /** Kill or pause on the nth time this point is reached. */
  at: HookPoint | null;
  nth: number;
  action: "kill" | "pause";
}

const job = JSON.parse(process.argv[2]!) as Job;
const client = new MongoClient(job.uri);
await client.connect();
const db = client.db(job.dbName);
process.send?.({ type: "started" });
let seen = 0;
let woke = false;
let committedAfterWaking = 0;

const hook = async (point: HookPoint) => {
  if (woke && point === "batch-committed") committedAfterWaking += 1;
  if (point !== job.at) return;
  seen += 1;
  if (seen !== job.nth) return;
  if (job.action === "kill") {
    process.kill(process.pid, "SIGKILL");
    await new Promise(() => {});
  }
  // Pause like a worker stuck in a long garbage collection, until the parent says to carry on.
  process.send?.({ type: "paused", point });
  await new Promise<void>((resolve) => process.once("message", () => resolve()));
  woke = true;
};

let batches = 0;
let refused = false;
for (let i = 0; i < 10_000; i++) {
  const r = await advanceRun(client, db, {
    workspaceId: job.workspaceId,
    runId: new ObjectId(job.runId),
    workerId: `worker-${process.pid}`,
    budgetMs: 60_000,
    leaseMs: job.leaseMs,
    hook,
  });
  batches += r.batchesThisCall;
  if (r.busy?.reason.includes("took over")) {
    refused = true;
    break;
  }
  if (r.done) break;
  if (r.busy) await new Promise((res) => setTimeout(res, Math.max(20, r.busy!.retryAfterMs)));
}
process.send?.({ type: "finished", batches, refused, committedAfterWaking });
await client.close();
process.exit(0);
