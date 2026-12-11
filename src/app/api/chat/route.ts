import { jsonError, isUuid, readJson, requireUser } from "@/lib/api";
import { openCompletionStream, ProviderError, type ChatTurn } from "@/lib/ai";
import { LIMITS } from "@/lib/limits";
import { isMode, SYSTEM_PROMPTS } from "@/lib/modes";

export const maxDuration = 60;

/** Marks the end of streamed text and the start of a JSON error trailer. */
const ERROR_MARK = "\u0000";

export async function POST(req: Request) {
  const auth = await requireUser();
  if ("error" in auth) return auth.error;
  const { supabase, userId } = auth;

  const body = await readJson(req);
  if (!body) return jsonError(400, "Invalid request body.");
  const { threadId, mode } = body;
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!isUuid(threadId)) return jsonError(400, "Missing or invalid thread id.");
  if (!isMode(mode)) return jsonError(400, "Unknown assistant mode.");
  if (!message) return jsonError(400, "Message can't be empty.");
  if (message.length > LIMITS.messageChars)
    return jsonError(413, `Messages are limited to ${LIMITS.messageChars.toLocaleString()} characters.`);

  // RLS returns no row for a thread owned by someone else, so this is also the ownership check.
  const { data: thread } = await supabase.from("threads").select("id, title").eq("id", threadId).maybeSingle();
  if (!thread) return jsonError(404, "Thread not found.");

  // Per-user rate limit, counted in the database so it holds across serverless instances.
  const since = new Date(Date.now() - 60_000).toISOString();
  const { count } = await supabase
    .from("messages")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("role", "user")
    .gte("created_at", since);
  if ((count ?? 0) >= LIMITS.messagesPerMinute)
    return jsonError(429, "You're sending messages quickly. Wait a few seconds and try again.");

  const { data: userMsg, error: insertErr } = await supabase
    .from("messages")
    .insert({ thread_id: threadId, role: "user", content: message, mode })
    .select("id")
    .single();
  if (insertErr || !userMsg) return jsonError(500, "Couldn't save your message. Please try again.");

  if (thread.title === "New thread") {
    const title = message.replace(/\s+/g, " ").slice(0, 60);
    await supabase.from("threads").update({ title, mode }).eq("id", threadId);
  } else {
    await supabase.from("threads").update({ mode }).eq("id", threadId);
  }

  const { data: rows } = await supabase
    .from("messages")
    .select("role, content")
    .eq("thread_id", threadId)
    .order("created_at", { ascending: false })
    .limit(LIMITS.historyMessages);
  const history: ChatTurn[] = (rows ?? []).reverse().map((r) => ({ role: r.role, content: r.content }));

  let tokens: AsyncGenerator<string>;
  try {
    tokens = await openCompletionStream({ system: SYSTEM_PROMPTS[mode], history, signal: req.signal });
  } catch (e) {
    // Nothing was generated: drop the user message so a retry doesn't duplicate it.
    await supabase.from("messages").delete().eq("id", userMsg.id);
    if (e instanceof ProviderError) {
      console.error("[chat] provider error", e.status, e.message);
      return jsonError(e.status, e.userMessage);
    }
    console.error("[chat] unexpected error", e);
    return jsonError(500, "Something went wrong starting the response.");
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let full = "";
      let failure: string | null = null;
      try {
        for await (const delta of tokens) {
          full += delta;
          try {
            controller.enqueue(encoder.encode(delta));
          } catch {
            break; // client disconnected
          }
        }
      } catch (e) {
        if ((e as Error).name !== "AbortError") {
          console.error("[chat] stream error", e);
          failure = e instanceof ProviderError ? e.userMessage : "The response was interrupted. You can retry.";
        }
      }
      if (full.trim()) {
        const content = full.slice(0, LIMITS.artifactChars);
        await supabase.from("messages").insert({ thread_id: threadId, role: "assistant", content, mode });
      }
      try {
        if (failure) controller.enqueue(encoder.encode(ERROR_MARK + JSON.stringify({ error: failure })));
        controller.close();
      } catch {
        // The browser already went away (stop button / tab closed); the answer is saved regardless.
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
    },
  });
}
