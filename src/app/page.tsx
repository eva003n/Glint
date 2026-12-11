import { redirect } from "next/navigation";
import { Workspace, type Message, type ThreadRow } from "@/components/Workspace";
import { providerLabel } from "@/lib/ai";
import { createClient } from "@/lib/supabase/server";

// Per-user / per-request data (session cookie, share id): render on request, no static shell.
export const instant = false;

export default async function Home(props: PageProps<"/">) {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) redirect("/login");
  const email = (claims.claims.email as string | undefined) ?? "";

  const { data: threads } = await supabase
    .from("threads")
    .select("id, title, mode, updated_at")
    .order("updated_at", { ascending: false })
    .limit(200);

  const sp = await props.searchParams;
  const requested = typeof sp.t === "string" ? sp.t : null;
  const list = (threads ?? []) as ThreadRow[];
  const initialThreadId = requested && list.some((t) => t.id === requested) ? requested : (list[0]?.id ?? null);

  let initialMessages: Message[] = [];
  if (initialThreadId) {
    const { data } = await supabase
      .from("messages")
      .select("id, role, content, mode")
      .eq("thread_id", initialThreadId)
      .order("created_at", { ascending: true });
    initialMessages = (data ?? []) as Message[];
  }

  return (
    <Workspace
      email={email}
      providerLabel={providerLabel()}
      initialThreads={list}
      initialThreadId={initialThreadId}
      initialMessages={initialMessages}
    />
  );
}
