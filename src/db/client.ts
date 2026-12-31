import { MongoClient, type Db } from "mongodb";
import { ensureIndexes } from "./indexes.ts";

interface Cached {
  client: MongoClient;
  db: Db;
  ready: Promise<void>;
}

const globalCache = globalThis as unknown as { __rowcallMongo?: Cached };

/**
 * One client per process, reused across requests (serverless functions keep it between invocations).
 * MONGODB_URI picks the database; `npm run dev` sets it to a local in-memory replica set when it is missing.
 */
export async function getDb(): Promise<{ client: MongoClient; db: Db }> {
  if (!globalCache.__rowcallMongo) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is not set. Run `npm run dev` to start a local database.");
    const client = new MongoClient(uri, { maxPoolSize: 10, serverSelectionTimeoutMS: 8_000 });
    const db = client.db(process.env.MONGODB_DB ?? "rowcall");
    const ready = client.connect().then(() => ensureIndexes(db));
    globalCache.__rowcallMongo = { client, db, ready };
    ready.catch(() => {
      globalCache.__rowcallMongo = undefined;
    });
  }
  const cached = globalCache.__rowcallMongo;
  await cached.ready;
  return { client: cached.client, db: cached.db };
}
