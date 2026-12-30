import { ForbiddenError, AppError, ServerBusyError } from "@/server/errors";
import { scopeOf } from "@/server/auth";
import { readTogether } from "@/server/db";
import { changeExpenses, listCategories, listExpenses } from "@/server/expenses";
import { getActor } from "@/server/request";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

function fail(error: unknown) {
  if (error instanceof ForbiddenError) return Response.json({ error: "Only the owner can see or change expenses." }, { status: 403 });
  if (error instanceof AppError) return Response.json({ error: error.message }, { status: 400 });
  if (error instanceof ServerBusyError) return Response.json({ error: error.message }, { status: 503, headers: { "Retry-After": "5" } });
  throw error;
}

/** The owner's expenses in `?from=YYYY-MM-DD&to=YYYY-MM-DD`, with the categories. */
export async function GET(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  const q = new URL(request.url).searchParams;
  try {
    const [categories, expenses] = await readTogether(scopeOf(actor), async () => [await listCategories(actor), await listExpenses(actor, { from: q.get("from") ?? "", to: q.get("to") ?? "" })] as const);
    return Response.json({ categories, expenses }, { headers });
  } catch (error) { return fail(error); }
}

/** Adds, corrects or hides an expense, or adds, renames or hides a category. Needs the internet. */
export async function POST(request: Request) {
  const actor = await getActor();
  if (!actor || actor.mustChangePassword) return Response.json({ error: "Log in first." }, { status: 401 });
  try {
    return Response.json(await changeExpenses(actor, await request.json().catch(() => null)), { headers });
  } catch (error) { return fail(error); }
}
