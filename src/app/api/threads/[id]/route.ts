import type { NextRequest } from "next/server";
import { isUuid, jsonError, readJson, requireUser } from "@/lib/api";
import { LIMITS } from "@/lib/limits";
import { isMode } from "@/lib/modes";

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/threads/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(404, "Thread not found.");
  const auth = await requireUser();
  if ("error" in auth) return auth.error;

  const { data: thread } = await auth.supabase.from("threads").select("id, title, mode, updated_at").eq("id", id).maybeSingle();
  if (!thread) return jsonError(404, "Thread not found.");
  const { data: messages, error } = await auth.supabase
    .from("messages")
    .select("id, role, content, mode, created_at")
    .eq("thread_id", id)
    .order("created_at", { ascending: true });
  if (error) return jsonError(500, "Couldn't load messages.");
  return Response.json({ thread, messages }, { headers: { "cache-control": "no-store" } });
}

export async function PATCH(req: NextRequest, ctx: RouteContext<"/api/threads/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(404, "Thread not found.");
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const body = await readJson(req);
  if (!body) return jsonError(400, "Invalid request body.");

  const patch: { title?: string; mode?: string } = {};
  if (typeof body.title === "string") {
    const title = body.title.trim();
    if (!title || title.length > LIMITS.titleChars) return jsonError(400, `Titles must be 1–${LIMITS.titleChars} characters.`);
    patch.title = title;
  }
  if (body.mode !== undefined) {
    if (!isMode(body.mode)) return jsonError(400, "Unknown assistant mode.");
    patch.mode = body.mode;
  }
  if (!Object.keys(patch).length) return jsonError(400, "Nothing to update.");
  const { data } = await auth.supabase.from("threads").update(patch).eq("id", id).select("id, title, mode, updated_at");
  if (!data?.length) return jsonError(404, "Thread not found.");
  return Response.json({ thread: data[0] });
}

export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/threads/[id]">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return jsonError(404, "Thread not found.");
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  // RLS limits the delete to the caller's rows; zero rows deleted means "not yours / not found".
  const { data } = await auth.supabase.from("threads").delete().eq("id", id).select("id");
  if (!data?.length) return jsonError(404, "Thread not found.");
  return new Response(null, { status: 204 });
}
