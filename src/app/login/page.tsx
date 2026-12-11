import type { Metadata } from "next";
import { Logo } from "@/components/Logo";
import { AuthForm } from "@/components/AuthForm";

// Per-user / per-request data (session cookie, share id): render on request, no static shell.
export const instant = false;

export const metadata: Metadata = { title: "Sign in" };

const FEATURES = [
  {
    name: "UI Builder",
    blurb: "HTML & CSS in a sandboxed preview",
    tint: "bg-violet-tint text-violet",
    path: "m8 7-5 5 5 5M16 7l5 5-5 5",
  },
  {
    name: "Diagrammer",
    blurb: "Mermaid architecture & flows",
    tint: "bg-mint-tint text-mint",
    path: "M3 3h7v6H3zM14 15h7v6h-7zM6.5 9v4a2 2 0 0 0 2 2H14",
  },
  {
    name: "API Spec",
    blurb: "Formatted JSON & OpenAPI drafts",
    tint: "bg-[#2b1a1f] text-coral",
    path: "M8 3H6a2 2 0 0 0-2 2v4l-2 3 2 3v4a2 2 0 0 0 2 2h2M16 3h2a2 2 0 0 1 2 2v4l2 3-2 3v4a2 2 0 0 1-2 2h-2",
  },
];

export default async function LoginPage(props: PageProps<"/login">) {
  const sp = await props.searchParams;
  const notice = sp.error === "confirm" ? "That confirmation link is invalid or has expired. Sign in or request a new one." : null;

  return (
    <div className="flex min-h-screen flex-wrap">
      <section className="flex min-w-0 flex-[1_1_520px] flex-col gap-8 border-r border-line bg-panel px-8 py-12 sm:px-14">
        <Logo size={34} />
        <div className="flex max-w-[520px] flex-1 flex-col justify-center gap-5">
          <h1 className="font-display text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl">
            Talk it through.
            <br />
            <span className="text-violet">Watch it render.</span>
          </h1>
          <p className="text-base leading-relaxed text-muted">
            An AI workspace where every answer becomes something you can see — components, diagrams and API specs,
            rendered live beside the conversation.
          </p>
          <ul className="mt-2 flex flex-col gap-3">
            {FEATURES.map((f) => (
              <li key={f.name} className="flex items-center gap-3">
                <span className={`flex h-9 w-9 items-center justify-center rounded-[10px] ${f.tint}`}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                    <path d={f.path} />
                  </svg>
                </span>
                <span>
                  <b className="font-semibold">{f.name}</b> <span className="text-muted">— {f.blurb}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="text-xs text-faint">Your threads are private to your account. Shared snapshots are read-only.</p>
      </section>
      <section className="flex min-w-0 flex-[1_1_420px] items-center justify-center px-8 py-12">
        <AuthForm notice={notice} />
      </section>
    </div>
  );
}
