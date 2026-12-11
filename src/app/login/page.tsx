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
    <div className="flex min-h-dvh flex-col lg:flex-row">
      <section className="flex min-w-0 flex-col gap-6 px-6 pb-2 pt-5 lg:flex-[1_1_520px] lg:gap-8 lg:border-r lg:border-line lg:bg-panel lg:px-14 lg:py-12">
        <Logo size={30} />
        <div className="flex max-w-[520px] flex-col gap-3 lg:flex-1 lg:justify-center lg:gap-5">
          <h1 className="font-display text-[32px] font-bold leading-[1.08] tracking-tight lg:text-5xl lg:leading-[1.05]">
            Talk it through.
            <br />
            <span className="text-violet">Watch it render.</span>
          </h1>
          <p className="text-[15px] leading-relaxed text-muted lg:hidden">
            Components, diagrams and API specs, rendered live beside the conversation.
          </p>
          <p className="hidden text-base leading-relaxed text-muted lg:block">
            An AI workspace where every answer becomes something you can see — components, diagrams and API specs,
            rendered live beside the conversation.
          </p>
          {/* Mobile: the three modes as compact chips */}
          <ul className="mt-0.5 flex flex-wrap gap-1.5 lg:hidden">
            {FEATURES.map((f) => (
              <li key={f.name} className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs ${f.tint}`}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d={f.path} />
                </svg>
                {f.name}
              </li>
            ))}
          </ul>
          <ul className="mt-2 hidden flex-col gap-3 lg:flex">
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
        <p className="hidden text-xs text-faint lg:block">Your threads are private to your account. Shared snapshots are read-only.</p>
      </section>
      <section className="flex min-w-0 flex-1 flex-col px-6 pb-6 pt-4 lg:flex-[1_1_420px] lg:items-center lg:justify-center lg:px-8 lg:py-12">
        <AuthForm notice={notice} />
        <p className="mt-auto pt-10 text-xs leading-normal text-faint lg:hidden">
          Your threads are private to your account. Shared snapshots are read-only.
        </p>
      </section>
    </div>
  );
}
