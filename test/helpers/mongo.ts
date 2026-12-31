import { MongoClient, type Db } from "mongodb";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { ensureIndexes } from "../../src/db/indexes.ts";

export interface TestDb {
  uri: string;
  client: MongoClient;
  db: Db;
  stop: () => Promise<void>;
}

/** A real single-node replica set, so transactions behave as they do in production. */
export async function startTestDb(name = "rowcall_test"): Promise<TestDb> {
  const replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const client = new MongoClient(replSet.getUri());
  await client.connect();
  const db = client.db(name);
  await ensureIndexes(db);
  return {
    uri: replSet.getUri(),
    client,
    db,
    stop: async () => {
      await client.close();
      await replSet.stop();
    },
  };
}
