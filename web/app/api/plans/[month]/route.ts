import { databaseFailure, requireSession } from "@/lib/api";
import { planInputSchema } from "@/lib/budget";
import { isMonth } from "@/lib/dates";

/** PUT /api/plans/2027-01: saves the month's plan (income, saving goal, fixed costs), replacing an earlier one. */
export async function PUT(request: Request, ctx: RouteContext<"/api/plans/[month]">) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const { month } = await ctx.params;
  if (!isMonth(month)) return Response.json({ error: "Ungültiger Monat (Format: JJJJ-MM)." }, { status: 400 });

  const body = planInputSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Bitte prüfe die Beträge (nur Zahlen größer als 0)." }, { status: 400 });

  try {
    return Response.json({ plan: await session.store.savePlan(session.userId, month, body.data) });
  } catch (error) {
    return databaseFailure(error);
  }
}

/** DELETE /api/plans/2027-01: removes the month's plan; receipts are not touched. */
export async function DELETE(_request: Request, ctx: RouteContext<"/api/plans/[month]">) {
  const session = await requireSession();
  if (session instanceof Response) return session;
  const { month } = await ctx.params;
  if (!isMonth(month)) return Response.json({ error: "Ungültiger Monat (Format: JJJJ-MM)." }, { status: 400 });
  try {
    const deleted = await session.store.deletePlan(session.userId, month);
    return deleted ? Response.json({ deleted: true }) : Response.json({ error: "Für diesen Monat gibt es keinen Plan." }, { status: 404 });
  } catch (error) {
    return databaseFailure(error);
  }
}
