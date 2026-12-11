import "server-only";
import { createClient, getUserId } from "@/lib/supabase/server";

export function jsonError(status: number, error: string) {
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Resolves the signed-in user, or returns a 401 Response for the route to send back. */
export async function requireUser() {
  const supabase = await createClient();
  const userId = await getUserId(supabase);
  if (!userId) return { error: jsonError(401, "Please sign in to continue.") } as const;
  return { supabase, userId } as const;
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const body = await req.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
