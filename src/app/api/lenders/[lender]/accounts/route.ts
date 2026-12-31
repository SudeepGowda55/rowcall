import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { collections } from "@/db/collections.ts";
import { findLender } from "@/engine/runs.ts";
import { handle, HttpError, parseLender } from "@/server/http.ts";
import { presentAccount, presentChange } from "@/server/present.ts";

const query = z.object({
  ref: z.string().min(1).max(60).optional(),
  after: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** Loaded accounts, masked. With ?ref= returns one account and every change made to it. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ lender: string }> }) {
  return handle(req, async ({ db, workspace }) => {
    const lender = await findLender(db, workspace.id, parseLender((await params).lender));
    const q = query.parse(Object.fromEntries(req.nextUrl.searchParams));
    const c = collections(db);
    if (q.ref) {
      const account = await c.accounts.findOne({ workspaceId: workspace.id, lenderId: lender._id, accountRef: q.ref });
      if (!account) throw new HttpError(404, "not_found", "No such account.");
      const changes = await c.accountChanges.find({ workspaceId: workspace.id, lenderId: lender._id, accountRef: q.ref }).sort({ at: -1 }).limit(100).toArray();
      return NextResponse.json({ account: presentAccount(account), changes: changes.map(presentChange) });
    }
    const filter = { workspaceId: workspace.id, lenderId: lender._id, ...(q.after ? { accountRef: { $gt: q.after } } : {}) };
    const [accounts, total] = await Promise.all([
      c.accounts.find(filter).sort({ accountRef: 1 }).limit(q.limit).toArray(),
      c.accounts.countDocuments({ workspaceId: workspace.id, lenderId: lender._id }),
    ]);
    return NextResponse.json({ total, accounts: accounts.map(presentAccount), next: accounts.length === q.limit ? accounts.at(-1)!.accountRef : null });
  });
}
