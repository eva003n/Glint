import { jsonError, readJson, requireUser } from "@/lib/api";
import { isMode } from "@/lib/modes";

export async function GET() {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { data, error } = await auth.supabase
    .from("threads")
    .select("id, title, mode, updated_at")
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) return jsonError(500, "Couldn't load your threads.");
  return Response.json({ threads: data }, { headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const body = (await readJson(req)) ?? {};
  const mode = isMode(body.mode) ? body.mode : "ui";
  const { data, error } = await auth.supabase
    .from("threads")
    .insert({ mode })
    .select("id, title, mode, updated_at")
    .single();
  if (error) return jsonError(500, "Couldn't create a thread.");
  return Response.json({ thread: data }, { status: 201 });
}
