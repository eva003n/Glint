"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

type Mode = "in" | "up";

export function AuthForm({ notice }: { notice: string | null }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(notice);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (mode === "up" && password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }
    setBusy(true);
    const supabase = createClient();
    try {
      if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        router.replace("/");
        router.refresh();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/confirm` },
        });
        if (error) throw error;
        if (data.session) {
          router.replace("/");
          router.refresh();
        } else {
          setInfo("Check your inbox for a confirmation link, then sign in.");
          setMode("in");
        }
      }
    } catch (err) {
      const msg = (err as Error).message || "Something went wrong.";
      setError(/rate limit/i.test(msg) ? "Too many attempts. Wait a minute and try again." : msg);
    } finally {
      setBusy(false);
    }
  }

  const tab = (m: Mode) =>
    `h-10 flex-1 rounded-[9px] text-sm lg:h-[38px] transition-colors ${mode === m ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"}`;
  const input =
    "h-12 rounded-[10px] border border-edge bg-surface px-3.5 text-base text-fg lg:h-11 lg:px-3 lg:text-sm placeholder:text-faint focus:border-violet focus:outline-none";

  return (
    <form onSubmit={submit} className="flex w-full max-w-[380px] flex-col gap-3.5 lg:gap-[18px]" noValidate>
      <div role="tablist" aria-label="Account" className="flex gap-1 rounded-xl border border-line-2 bg-surface-2 p-1">
        <button type="button" role="tab" aria-selected={mode === "in"} className={tab("in")} onClick={() => setMode("in")}>
          Sign in
        </button>
        <button type="button" role="tab" aria-selected={mode === "up"} className={tab("up")} onClick={() => setMode("up")}>
          Create account
        </button>
      </div>
      <h2 className="mt-1 font-display text-[22px] font-semibold lg:text-[26px]">{mode === "in" ? "Welcome back" : "Create your workspace"}</h2>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-[13px] text-soft">Email</label>
        <input id="email" type="email" autoComplete="email" required placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-[13px] text-soft">Password</label>
        <input
          id="password"
          type="password"
          required
          minLength={mode === "up" ? 8 : undefined}
          autoComplete={mode === "in" ? "current-password" : "new-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={input}
        />
        {mode === "up" && <span className="text-xs text-faint">At least 8 characters.</span>}
      </div>

      {error && (
        <p role="alert" className="rounded-[10px] border border-coral-line bg-coral-bg px-3 py-2.5 text-[13px] text-coral-fg">
          {error}
        </p>
      )}
      {info && (
        <p role="status" className="rounded-[10px] border border-line-2 bg-surface px-3 py-2.5 text-[13px] leading-normal text-muted">
          {info}
        </p>
      )}

      <button
        type="submit"
        disabled={busy || !email || !password}
        className="mt-1 h-[50px] rounded-xl bg-violet lg:mt-0 lg:h-[46px] lg:rounded-[10px] text-[15px] font-semibold text-violet-ink transition hover:bg-violet-hi disabled:cursor-not-allowed disabled:opacity-60"
      >
        {busy ? "Please wait…" : mode === "in" ? "Sign in" : "Create account"}
      </button>
      {mode === "up" && <p className="rounded-[10px] border border-line-2 bg-surface px-3 py-2.5 text-[13px] leading-normal text-muted lg:border-0 lg:bg-transparent lg:p-0">We&apos;ll email a confirmation link before your first sign-in.</p>}
    </form>
  );
}
