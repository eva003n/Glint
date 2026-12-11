import { isUuid, jsonError, readJson, requireUser } from "@/lib/api";
import { kindForLanguage } from "@/lib/artifacts";
import { LIMITS } from "@/lib/limits";

export async function POST(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const body = await readJson(req);
  if (!body) return jsonError(400, "Invalid request body.");

  const language = typeof body.language === "string" ? body.language.toLowerCase().slice(0, 20) : "";
  const kind = kindForLanguage(language);
  const content = typeof body.content === "string" ? body.content : "";
  const title = typeof body.title === "string" ? body.title.trim().slice(0, LIMITS.titleChars) : "";
  const threadId = body.threadId === undefined || body.threadId === null ? null : body.threadId;

  if (!kind) return jsonError(400, "This artifact type can't be shared.");
  if (!content.trim()) return jsonError(400, "Nothing to share.");
  if (content.length > LIMITS.artifactChars) return jsonError(413, "This artifact is too large to share.");
  if (!title) return jsonError(400, "A title is required.");
  if (threadId !== null && !isUuid(threadId)) return jsonError(400, "Invalid thread id.");

  const { data, error } = await auth.supabase
    .from("snapshots")
    .insert({ title, kind, language, content, thread_id: threadId })
    .select("share_id")
    .single();
  if (error || !data) return jsonError(error?.code === "42501" ? 404 : 500, "Couldn't create the snapshot.");

  const origin = new URL(req.url).origin;
  return Response.json({ shareId: data.share_id, url: `${origin}/s/${data.share_id}` }, { status: 201 });
}
