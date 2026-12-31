/**
 * Starts Next with a database. If MONGODB_URI is set it is used as is; otherwise a local in-memory
 * replica set is started (transactions need a replica set) and stopped again on exit.
 *
 *   npm run dev            next dev
 *   npm run dev -- start   next start (after npm run build)
 */
import { spawn } from "node:child_process";
import { MongoMemoryReplSet } from "mongodb-memory-server";

const mode = process.argv[2] === "start" ? "start" : "dev";
let replSet: MongoMemoryReplSet | null = null;
let uri = process.env.MONGODB_URI;

if (!uri) {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  uri = replSet.getUri();
  console.log("Started a local in-memory MongoDB replica set (data is lost when this stops).");
}

const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", mode, ...process.argv.slice(mode === "start" ? 3 : 2)], {
  stdio: "inherit",
  env: { ...process.env, MONGODB_URI: uri },
});

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  if (next.exitCode === null) next.kill("SIGTERM");
  await replSet?.stop();
  process.exit(code);
}

next.on("exit", (code) => void stop(code ?? 0));
process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));
