import type { NextRequest } from "next/server";
import { jsonError, requireUser } from "@/lib/api";

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/snapshots/[shareId]">) {
  const { shareId } = await ctx.params;
  if (!/^[0-9a-f]{24}$/.test(shareId)) return jsonError(404, "Snapshot not found.");
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { data } = await auth.supabase.from("snapshots").delete().eq("share_id", shareId).select("id");
  if (!data?.length) return jsonError(404, "Snapshot not found.");
  return new Response(null, { status: 204 });
}
