import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { SnapshotView } from "@/components/SnapshotView";
import { Logo } from "@/components/Logo";
import { kindForLanguage, type ArtifactKind } from "@/lib/artifacts";
import { createClient } from "@/lib/supabase/server";

// Per-user / per-request data (session cookie, share id): render on request, no static shell.
export const instant = false;

type Snapshot = { share_id: string; title: string; kind: ArtifactKind; language: string | null; content: string; created_at: string };

const KIND: Record<ArtifactKind, string> = { html: "UI Builder · HTML", markdown: "Docs · Markdown", mermaid: "Diagrammer · Mermaid", json: "API Spec · JSON" };

// Public route: the RPC runs as security definer and returns only the one snapshot whose
// unguessable id matches. Works with or without a session.
const getSnapshot = cache(async (shareId: string): Promise<Snapshot | null> => {
  if (!/^[0-9a-f]{24}$/.test(shareId)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_snapshot", { p_share_id: shareId });
  if (error || !data?.length) return null;
  return data[0] as Snapshot;
});

export async function generateMetadata(props: PageProps<"/s/[shareId]">): Promise<Metadata> {
  const snap = await getSnapshot((await props.params).shareId);
  return { title: snap ? snap.title : "Snapshot not found", robots: { index: false } };
}

export default async function SharePage(props: PageProps<"/s/[shareId]">) {
  const snap = await getSnapshot((await props.params).shareId);
  if (!snap) notFound();
  const language = snap.language ?? snap.kind;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex h-[60px] items-center gap-2.5 border-b border-line bg-panel pl-4 pr-3 lg:h-auto lg:gap-3.5 lg:px-6 lg:py-3">
        <Logo />
        <span className="flex items-center gap-1.5 rounded-full border border-edge px-2 py-1 text-[11px] text-soft lg:px-2.5 lg:text-xs">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
          Read-only<span className="hidden lg:inline">&nbsp;snapshot</span>
        </span>
        <div className="flex-1" />
        <Link href="/login" className="flex h-11 shrink-0 items-center rounded-[10px] bg-violet px-3.5 font-semibold text-violet-ink hover:bg-violet-hi lg:h-[38px] lg:px-4">
          Try Glint<span className="hidden lg:inline">&nbsp;free</span>
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-[1180px] flex-1 flex-col gap-3.5 px-4 pb-6 pt-5 lg:gap-5 lg:px-6 lg:pb-12 lg:pt-8">
        <SnapshotView
          title={snap.title}
          kindLabel={KIND[kindForLanguage(language) ?? snap.kind]}
          shared={new Date(snap.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
          artifact={{ kind: snap.kind, language, code: snap.content, complete: true, filename: snap.title }}
        />
        <p className="flex items-start gap-2 text-xs leading-normal text-faint lg:items-center">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" aria-hidden="true" className="mt-0.5 shrink-0 lg:mt-0"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
          Rendered in a sandbox with scripts disabled. Made with Glint by a signed-in user; their other threads stay private.
        </p>
      </main>
    </div>
  );
}
