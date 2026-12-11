"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArtifactBody, CopyButton, KindBadge, Tabs } from "@/components/ArtifactViewer";
import { Logo, LogoMark, Spark } from "@/components/Logo";
import { useDictation } from "@/components/useDictation";
import { artifactsOf, parseSegments, type Artifact } from "@/lib/artifacts";
import { LIMITS } from "@/lib/limits";
import { MODES, type ModeId } from "@/lib/modes";

export type ThreadRow = { id: string; title: string; mode: ModeId; updated_at: string };
export type Message = { id: string; role: "user" | "assistant"; content: string; mode?: ModeId | null };
type Share = { url: string; shareId: string };

const ERROR_MARK = "\u0000";
const STREAM_ID = "streaming";

function timeAgo(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "yesterday";
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

const modeLabel = (m: ModeId) => MODES.find((x) => x.id === m)?.label ?? m;

async function errorFrom(res: Response) {
  try {
    const j = await res.json();
    if (typeof j.error === "string") return j.error;
  } catch {}
  return `Request failed (${res.status}).`;
}

export function Workspace({
  email,
  providerLabel,
  initialThreads,
  initialThreadId,
  initialMessages,
}: {
  email: string;
  providerLabel: string;
  initialThreads: ThreadRow[];
  initialThreadId: string | null;
  initialMessages: Message[];
}) {
  const [threads, setThreads] = useState<ThreadRow[]>(initialThreads);
  const [activeId, setActiveId] = useState<string | null>(initialThreadId);
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [loadingThread, setLoadingThread] = useState(false);
  const [mode, setMode] = useState<ModeId>(initialThreads.find((t) => t.id === initialThreadId)?.mode ?? "ui");
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastFailed, setLastFailed] = useState<string | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [tab, setTab] = useState<"preview" | "code">("preview");
  const [shares, setShares] = useState<Record<string, Share>>({});
  const [shareOpen, setShareOpen] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  // Below the lg breakpoint only one pane shows at a time; the thread list becomes a drawer.
  const [mobileView, setMobileView] = useState<"chat" | "preview">("chat");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [seenArtifacts, setSeenArtifacts] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const dictation = useDictation((text) => setInput((v) => (v ? `${v.trimEnd()} ${text}` : text).slice(0, LIMITS.messageChars)));

  const activeThread = threads.find((t) => t.id === activeId) ?? null;

  // ── Load a thread's messages ───────────────────────────────
  const loadThread = useCallback(async (id: string) => {
    setLoadingThread(true);
    setError(null);
    try {
      const res = await fetch(`/api/threads/${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error(await errorFrom(res));
      const data = (await res.json()) as { thread: ThreadRow; messages: Message[] };
      setMessages(data.messages);
      setMode(data.thread.mode);
      setSelectedKey(null);
    } catch (e) {
      setMessages([]);
      setError((e as Error).message);
    } finally {
      setLoadingThread(false);
    }
  }, []);

  function selectThread(id: string | null) {
    if (streaming !== null) return;
    setActiveId(id);
    setShareOpen(false);
    setDrawerOpen(false);
    setMobileView("chat");
    setLastFailed(null);
    window.history.replaceState(null, "", id ? `/?t=${id}` : "/");
    if (id) loadThread(id);
    else {
      setMessages([]);
      setSelectedKey(null);
      setError(null);
    }
  }

  const refreshThreads = useCallback(async () => {
    const res = await fetch("/api/threads", { cache: "no-store" });
    if (res.ok) setThreads((await res.json()).threads);
  }, []);

  async function createThread(): Promise<string | null> {
    const res = await fetch("/api/threads", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode }),
    });
    if (!res.ok) {
      setError(await errorFrom(res));
      return null;
    }
    const { thread } = (await res.json()) as { thread: ThreadRow };
    setThreads((ts) => [thread, ...ts]);
    setActiveId(thread.id);
    window.history.replaceState(null, "", `/?t=${thread.id}`);
    return thread.id;
  }

  async function deleteThread(t: ThreadRow) {
    if (!window.confirm(`Delete "${t.title}"? This can't be undone.`)) return;
    const res = await fetch(`/api/threads/${t.id}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) {
      setError(await errorFrom(res));
      return;
    }
    setThreads((ts) => ts.filter((x) => x.id !== t.id));
    if (t.id === activeId) selectThread(null);
  }

  async function renameThread(t: ThreadRow) {
    const title = window.prompt("Rename thread", t.title)?.trim();
    if (!title || title === t.title) return;
    const res = await fetch(`/api/threads/${t.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: title.slice(0, LIMITS.titleChars) }),
    });
    if (!res.ok) return setError(await errorFrom(res));
    const { thread } = await res.json();
    setThreads((ts) => ts.map((x) => (x.id === t.id ? { ...x, title: thread.title } : x)));
  }

  // ── Send & stream ──────────────────────────────────────────
  async function send(textArg?: string) {
    const text = (textArg ?? input).trim();
    if (!text || streaming !== null) return;
    if (text.length > LIMITS.messageChars) {
      setError(`Messages are limited to ${LIMITS.messageChars.toLocaleString()} characters.`);
      return;
    }
    dictation.stop();
    setError(null);
    setLastFailed(null);
    setShareOpen(false);

    const threadId = activeId ?? (await createThread());
    if (!threadId) return;

    const tempId = `local-${Date.now()}`;
    setMessages((m) => [...m, { id: tempId, role: "user", content: text, mode }]);
    setInput("");
    setSelectedKey(null); // follow the newest artifact
    setStreaming("");

    const controller = new AbortController();
    abortRef.current = controller;
    let full = "";
    let failure: string | null = null;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ threadId, message: text, mode }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        // Nothing was saved server-side: roll back and give the text back to the user.
        setMessages((m) => m.filter((x) => x.id !== tempId));
        setInput(text);
        setLastFailed(text);
        setError(await errorFrom(res));
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        full += decoder.decode(value, { stream: true });
        const cut = full.indexOf(ERROR_MARK);
        setStreaming(cut >= 0 ? full.slice(0, cut) : full);
      }
      full += decoder.decode();
    } catch (e) {
      if ((e as Error).name !== "AbortError") failure = "Connection lost while streaming. You can retry.";
    } finally {
      abortRef.current = null;
    }

    const cut = full.indexOf(ERROR_MARK);
    if (cut >= 0) {
      try {
        failure = JSON.parse(full.slice(cut + 1)).error;
      } catch {
        failure = "The response was interrupted.";
      }
      full = full.slice(0, cut);
    }
    setStreaming(null);
    if (full.trim()) setMessages((m) => [...m, { id: `local-a-${Date.now()}`, role: "assistant", content: full, mode }]);
    if (failure) {
      setError(failure);
      setLastFailed(text);
    }
    refreshThreads();
  }

  function stop() {
    abortRef.current?.abort();
  }

  // ── Artifacts ──────────────────────────────────────────────
  const allArtifacts = useMemo(() => {
    const list: Artifact[] = [];
    for (const m of messages) if (m.role === "assistant") list.push(...artifactsOf(m.content, m.id));
    if (streaming) list.push(...artifactsOf(streaming, STREAM_ID));
    return list;
  }, [messages, streaming]);

  const selected = (selectedKey && allArtifacts.find((a) => a.key === selectedKey)) || allArtifacts[allArtifacts.length - 1] || null;
  const share = selected ? shares[selected.key] : undefined;
  const unseenArtifacts = mobileView === "chat" && (allArtifacts.length > seenArtifacts || (selected !== null && !selected.complete));

  function showView(view: "chat" | "preview") {
    setMobileView(view);
    setSeenArtifacts(allArtifacts.length);
  }

  async function createShare() {
    if (!selected || !selected.complete) return;
    setShareOpen(true);
    if (shares[selected.key]) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const res = await fetch("/api/snapshots", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          threadId: activeId,
          title: activeThread?.title && activeThread.title !== "New thread" ? activeThread.title : selected.filename,
          language: selected.language,
          content: selected.code,
        }),
      });
      if (!res.ok) throw new Error(await errorFrom(res));
      const data = (await res.json()) as Share;
      setShares((s) => ({ ...s, [selected.key]: data }));
    } catch (e) {
      setShareError((e as Error).message);
    } finally {
      setShareBusy(false);
    }
  }

  async function revokeShare() {
    if (!selected || !share) return;
    const res = await fetch(`/api/snapshots/${share.shareId}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) return setShareError(await errorFrom(res));
    setShares((s) => {
      const n = { ...s };
      delete n[selected.key];
      return n;
    });
    setShareOpen(false);
  }

  // Escape closes the mobile drawer and the share sheet.
  useEffect(() => {
    if (!drawerOpen && !shareOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setDrawerOpen(false);
      setShareOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, shareOpen]);

  // Keep the chat pinned to the bottom while streaming.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const filtered = threads.filter((t) => t.title.toLowerCase().includes(query.trim().toLowerCase()));
  const visibleMessages: Message[] = streaming !== null ? [...messages, { id: STREAM_ID, role: "assistant", content: streaming, mode }] : messages;
  const tooLong = input.length > LIMITS.messageChars;

  return (
    <div className="flex h-dvh flex-col overflow-hidden lg:min-h-[640px]">
      {/* Top bar */}
      <header className="hidden flex-wrap items-center gap-4 border-b border-line bg-panel px-5 py-2.5 lg:flex">
        <Logo tagline />
        <div className="flex-1" />
        <div className="hidden items-center gap-2 text-xs text-muted md:flex">
          <span className="h-2 w-2 rounded-full bg-mint" />
          {providerLabel} · free tier
        </div>
        <form action="/auth/signout" method="post" className="flex items-center gap-2">
          <span className="flex h-9 items-center gap-2 rounded-full border border-edge py-1 pl-1 pr-3">
            <span className="flex h-[26px] w-[26px] items-center justify-center rounded-full bg-active text-[11px] font-semibold uppercase">
              {email.slice(0, 2)}
            </span>
            <span className="max-w-[180px] truncate text-[13px]">{email}</span>
          </span>
          <button type="submit" className="h-9 rounded-full border border-edge px-3 text-[13px] text-soft hover:border-violet hover:text-fg">
            Sign out
          </button>
        </form>
      </header>

      {/* Mobile top bar */}
      <header className="flex h-[60px] shrink-0 items-center gap-1 border-b border-line bg-panel pl-1 pr-2.5 lg:hidden">
        <button
          type="button"
          aria-label="Open threads"
          aria-expanded={drawerOpen}
          aria-controls="threads-drawer"
          onClick={() => setDrawerOpen(true)}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-soft hover:bg-surface-2"
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
        </button>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h1 className="truncate font-display text-[15px] font-semibold">{activeThread?.title ?? "New thread"}</h1>
          <span className="truncate text-[11px] text-faint">
            {modeLabel(mode)}
            {allArtifacts.length > 0 && ` · ${allArtifacts.length} artifact${allArtifacts.length === 1 ? "" : "s"}`}
          </span>
        </div>
        <div role="tablist" aria-label="View" className="flex shrink-0 gap-0.5 rounded-[11px] border border-line-2 bg-surface-2 p-[3px]">
          {(["chat", "preview"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={mobileView === v}
              onClick={() => showView(v)}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] ${mobileView === v ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"}`}
            >
              {v === "chat" ? "Chat" : "Preview"}
              {v === "preview" && unseenArtifacts && (
                <>
                  <span className="h-1.5 w-1.5 rounded-full bg-mint" aria-hidden="true" />
                  <span className="sr-only">(new)</span>
                </>
              )}
            </button>
          ))}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {drawerOpen && <div className="fixed inset-0 z-30 bg-[#08070b]/65 lg:hidden" onClick={() => setDrawerOpen(false)} aria-hidden="true" />}
        {/* Sidebar */}
        <aside
          id="threads-drawer"
          aria-label="Threads"
          className={`fixed inset-y-0 left-0 z-40 flex w-[316px] max-w-[86vw] shrink-0 flex-col gap-3.5 border-r border-edge bg-panel px-3 pb-4 pt-2.5 transition-[transform,visibility] duration-200 lg:visible lg:static lg:z-auto lg:w-[260px] lg:max-w-none lg:translate-x-0 lg:border-line lg:py-4 lg:transition-none ${drawerOpen ? "translate-x-0" : "invisible -translate-x-full"}`}
        >
          <div className="flex h-11 items-center gap-2.5 pl-1 lg:hidden">
            <LogoMark size={28} />
            <span className="flex-1 font-display text-lg font-bold tracking-tight">Glint</span>
            <button type="button" aria-label="Close threads" onClick={() => setDrawerOpen(false)} className="flex h-11 w-11 items-center justify-center rounded-[10px] text-soft hover:bg-surface-2">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </div>
          <button
            type="button"
            onClick={() => selectThread(null)}
            disabled={streaming !== null}
            className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-[10px] bg-violet font-semibold lg:h-10 text-violet-ink hover:bg-violet-hi disabled:opacity-60"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            New thread
          </button>
          <label className="flex h-11 shrink-0 items-center gap-2 rounded-[10px] border border-line-2 bg-surface-2 px-3 lg:h-9 lg:px-2.5">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9A93A8" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search threads" aria-label="Search threads" className="w-full bg-transparent text-base text-fg outline-none placeholder:text-faint lg:text-[13px]" />
          </label>
          <div className="px-1.5 text-[11px] uppercase tracking-[0.08em] text-faint">Threads</div>
          <nav aria-label="Thread list" className="scroll-thin -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1">
            {filtered.length === 0 && <p className="px-2 py-3 text-[13px] text-faint">{threads.length ? "No matches." : "No threads yet — say hello."}</p>}
            {filtered.map((t) => (
              <div key={t.id} className={`group flex items-center rounded-lg ${t.id === activeId ? "bg-hover" : "hover:bg-surface-2"}`}>
                <button
                  type="button"
                  onClick={() => selectThread(t.id)}
                  aria-current={t.id === activeId ? "page" : undefined}
                  className="flex min-h-[52px] min-w-0 flex-1 flex-col gap-0.5 px-2.5 py-2 text-left lg:min-h-11"
                >
                  <span className="truncate text-sm text-fg lg:text-[13px]">{t.title}</span>
                  <span className="text-xs text-faint lg:text-[11px]">{modeLabel(t.mode)} · {timeAgo(t.updated_at)}</span>
                </button>
                <span className="flex transition group-focus-within:opacity-100 group-hover:opacity-100 lg:opacity-0">
                  <button type="button" aria-label={`Rename ${t.title}`} onClick={() => renameThread(t)} className="flex h-11 w-10 items-center justify-center text-faint hover:text-fg lg:h-8 lg:w-7">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z" /></svg>
                  </button>
                  <button type="button" aria-label={`Delete ${t.title}`} onClick={() => deleteThread(t)} className="mr-1 flex h-11 w-10 items-center justify-center text-faint hover:text-coral lg:h-8 lg:w-7">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </div>
            ))}
          </nav>
          <p className="hidden border-t border-line px-1.5 pt-2.5 text-[11px] leading-normal text-faint lg:block">
            Threads sync to your account — open them from any device.
          </p>
          <div className="flex flex-col gap-2.5 border-t border-line pt-3 lg:hidden">
            <span className="flex items-center gap-2 px-1 text-xs text-faint">
              <span className="h-[7px] w-[7px] rounded-full bg-mint" />
              {providerLabel} · free tier
            </span>
            <form action="/auth/signout" method="post" className="flex items-center gap-2">
              <span className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-edge pl-1.5 pr-2.5">
                <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-active text-[11px] font-semibold uppercase">{email.slice(0, 2)}</span>
                <span className="truncate text-[13px]">{email}</span>
              </span>
              <button type="submit" className="h-11 shrink-0 rounded-full border border-edge px-3.5 text-[13px] text-soft hover:border-violet hover:text-fg">
                Sign out
              </button>
            </form>
          </div>
        </aside>

        {/* Chat */}
        <main className={`${mobileView === "chat" ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col border-line lg:flex lg:min-h-[520px] lg:flex-[1_1_420px] lg:border-r`}>
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-2.5 lg:px-5 lg:py-3">
            <h1 className="hidden min-w-[160px] flex-1 truncate lg:block font-display text-[17px] font-semibold">{activeThread?.title ?? "New thread"}</h1>
            <div role="tablist" aria-label="Assistant mode" className="flex flex-1 gap-0.5 rounded-[11px] border border-line-2 bg-surface-2 p-[3px] lg:flex-none lg:gap-1 lg:rounded-[10px]">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === m.id}
                  title={m.blurb}
                  onClick={() => setMode(m.id)}
                  disabled={streaming !== null}
                  className={`h-[38px] flex-1 rounded-lg px-2 text-[13px] lg:h-[30px] lg:flex-none lg:rounded-[7px] lg:px-3 ${mode === m.id ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div ref={scrollRef} className="scroll-thin flex flex-1 flex-col gap-4 overflow-y-auto px-4 py-5 lg:gap-5 lg:px-5 lg:py-6" aria-live="polite">
            {loadingThread && <p className="text-[13px] text-faint">Loading thread…</p>}
            {!loadingThread && visibleMessages.length === 0 && <EmptyState mode={mode} onPick={(t) => setInput(t)} />}
            {visibleMessages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="max-w-[86%] self-end lg:max-w-[80%] whitespace-pre-wrap break-words rounded-[14px_14px_4px_14px] border border-edge bg-hover px-3.5 py-3 leading-relaxed">
                  {m.content}
                </div>
              ) : (
                <AssistantMessage
                  key={m.id}
                  message={m}
                  live={m.id === STREAM_ID}
                  selectedKey={selected?.key ?? null}
                  onSelect={(key) => {
                    setSelectedKey(key);
                    setTab("preview");
                    setShareOpen(false);
                    showView("preview");
                  }}
                />
              ),
            )}
            {error && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-coral-line bg-coral-bg px-3.5 py-3 leading-normal">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FF8A7A" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="mt-0.5 shrink-0"><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
                <p className="flex-1 text-[13px] text-coral-fg">{error}</p>
                {lastFailed && (
                  <button type="button" onClick={() => send(lastFailed)} className="h-10 shrink-0 rounded-[10px] border border-coral-line px-4 text-[13px] text-coral hover:bg-coral-line/40 lg:h-8 lg:rounded-lg lg:px-3">
                    Retry
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Composer */}
          <form
            className="px-3 pb-3.5 pt-2 lg:px-5 lg:pb-4 lg:pt-3"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <div className={`flex flex-col gap-2 rounded-[14px] border bg-surface p-3 pb-2.5 ${tooLong ? "border-coral" : "border-edge focus-within:border-violet"}`}>
              <label htmlFor="prompt" className="sr-only">Message</label>
              <textarea
                id="prompt"
                rows={2}
                value={input}
                maxLength={LIMITS.messageChars + 200}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={dictation.listening ? "Listening…" : "Describe a component, diagram or API spec…"}
                className="scroll-thin max-h-48 resize-none bg-transparent text-base leading-normal lg:text-sm text-fg outline-none placeholder:text-faint"
              />
              <div className="flex items-center gap-2">
                {dictation.supported && (
                  <button
                    type="button"
                    aria-label={dictation.listening ? "Stop dictation" : "Dictate with voice"}
                    aria-pressed={dictation.listening}
                    onClick={dictation.toggle}
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl lg:h-10 lg:w-10 lg:rounded-[10px] border ${dictation.listening ? "border-mint bg-mint-tint text-mint" : "border-edge text-soft hover:text-fg"}`}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
                  </button>
                )}
                {dictation.listening && <span className="text-xs text-mint">Listening…</span>}
                {dictation.error && <span className="text-xs text-coral">{dictation.error}</span>}
                <div className="flex-1" />
                <span className={`text-xs ${tooLong ? "text-coral" : "text-faint"}`}>
                  {input.length.toLocaleString()} / {LIMITS.messageChars.toLocaleString()}
                </span>
                {streaming !== null ? (
                  <button type="button" onClick={stop} aria-label="Stop generating" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl lg:h-10 lg:w-10 lg:rounded-[10px] border border-edge text-soft hover:text-fg">
                    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" /></svg>
                  </button>
                ) : (
                  <button type="submit" aria-label="Send message" disabled={!input.trim() || tooLong} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl lg:h-10 lg:w-10 lg:rounded-[10px] bg-violet text-violet-ink hover:bg-violet-hi disabled:opacity-50">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                  </button>
                )}
              </div>
            </div>
          </form>
        </main>

        {/* Preview */}
        <section
          aria-label="Artifact preview"
          className={`${mobileView === "preview" ? "flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col bg-panel lg:flex lg:min-h-[520px] lg:flex-[1_1_480px]`}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5 border-b border-line px-3 py-2.5 lg:gap-2.5 lg:px-4 lg:py-3">
            {selected ? (
              <>
                <span className="font-mono text-[13px]">{selected.filename}</span>
                <KindBadge kind={selected.kind} />
                {!selected.complete && <span className="text-xs text-mint">writing…</span>}
              </>
            ) : (
              <span className="text-[13px] text-faint">Preview</span>
            )}
            <div className="hidden flex-1 lg:block" />
            {/* Mobile: tabs and actions wrap onto their own row */}
            <div className="basis-full lg:hidden" />
            {selected && (
              <>
                <Tabs tab={tab} onChange={setTab} />
                <CopyButton text={selected.code} />
                <button
                  type="button"
                  onClick={() => (shareOpen ? setShareOpen(false) : createShare())}
                  disabled={!selected.complete || selected.key.startsWith(STREAM_ID)}
                  aria-expanded={shareOpen}
                  className="flex h-11 w-11 shrink-0 items-center justify-center gap-1.5 rounded-[10px] border border-violet text-[13px] font-medium text-violet hover:bg-violet-tint disabled:opacity-50 lg:h-9 lg:w-auto lg:rounded-lg lg:px-3"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
                  <span className="sr-only lg:not-sr-only">Share snapshot</span>
                </button>
              </>
            )}
          </div>

          {shareOpen && selected && (
            <>
            {/* Mobile: bottom sheet over a scrim. Desktop: inline panel above the preview. */}
            <div className="fixed inset-0 z-40 bg-[#08070b]/65 lg:hidden" onClick={() => setShareOpen(false)} aria-hidden="true" />
            <div
              role="dialog"
              aria-label="Share snapshot"
              className="fixed inset-x-0 bottom-0 z-50 flex flex-col gap-3 rounded-t-[18px] border-t border-edge bg-surface-2 px-4 pb-6 pt-2.5 lg:static lg:z-auto lg:mx-4 lg:mt-3 lg:gap-2.5 lg:rounded-xl lg:border lg:p-3.5"
            >
              <span className="mx-auto h-1 w-10 rounded-full bg-[#423b52] lg:hidden" aria-hidden="true" />
              <div className={`items-center gap-2 ${share ? "flex" : "flex lg:hidden"}`}>
                <p className="flex-1 font-display text-lg font-semibold lg:font-sans lg:text-sm">{share ? "Read-only link created" : "Share snapshot"}</p>
                <button type="button" aria-label="Close" onClick={() => setShareOpen(false)} className="-mr-2.5 flex h-11 w-11 items-center justify-center rounded-[10px] text-soft lg:hidden">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
                </button>
              </div>
              {shareBusy && <p className="text-[13px] text-muted">Creating link…</p>}
              {shareError && <p role="alert" className="text-[13px] text-coral">{shareError}</p>}
              {share && (
                <>
                  <p className="text-sm leading-normal text-muted lg:text-[13px]">
                    Anyone with this link can view this artifact — no sign-in, and they can&apos;t see the rest of the thread.
                  </p>
                  <div className="grid grid-cols-2 gap-2 lg:flex lg:flex-wrap">
                    <input readOnly value={share.url} aria-label="Snapshot link" onFocus={(e) => e.target.select()} className="col-span-2 h-11 min-w-[200px] flex-1 rounded-[10px] border border-edge bg-ink px-3 font-mono text-[13px] text-fg lg:h-9 lg:rounded-lg lg:px-2.5 lg:text-xs" />
                    <CopyLink url={share.url} />
                    <a href={share.url} target="_blank" rel="noopener noreferrer" className="flex h-11 items-center justify-center rounded-[10px] border border-edge px-3 text-sm text-soft hover:text-fg lg:h-9 lg:rounded-lg lg:text-[13px]">Open</a>
                    <button type="button" onClick={revokeShare} className="h-11 rounded-[10px] border border-edge px-3 text-sm text-coral hover:border-coral hover:text-coral lg:h-9 lg:rounded-lg lg:text-[13px] lg:text-soft">Revoke</button>
                  </div>
                </>
              )}
            </div>
            </>
          )}

          <div className="flex min-h-0 flex-1 flex-col p-3 lg:p-4">
            {selected ? (
              <ArtifactBody artifact={selected} tab={tab} />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-2 p-8 text-center">
                <Spark size={22} />
                <p className="font-display text-base font-semibold">Nothing to preview yet</p>
                <p className="max-w-xs text-[13px] text-muted">HTML, Markdown, Mermaid diagrams and JSON from the chat render here, sandboxed.</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function CopyLink({ url }: { url: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(url).catch(() => {});
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
      className="col-span-2 h-12 rounded-xl bg-violet px-3.5 text-[15px] font-semibold text-violet-ink hover:bg-violet-hi lg:h-9 lg:rounded-lg lg:text-[13px]"
    >
      {done ? "Copied" : "Copy link"}
    </button>
  );
}

function AssistantMessage({
  message,
  live,
  selectedKey,
  onSelect,
}: {
  message: Message;
  live: boolean;
  selectedKey: string | null;
  onSelect: (key: string) => void;
}) {
  const segments = parseSegments(message.content, message.id);
  return (
    <div className="flex max-w-full gap-2.5 lg:max-w-[92%] lg:gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-edge bg-raised">
        <Spark />
      </span>
      <div className="flex min-w-0 flex-col gap-2.5 leading-relaxed">
        <span className="text-[11px] uppercase tracking-[0.08em] text-faint">{modeLabel(message.mode ?? "ui")}</span>
        {segments.length === 0 && live && <span className="text-faint">Thinking<span className="caret" /></span>}
        {segments.map((s, i) =>
          s.type === "text" ? (
            <p key={i} className="m-0 whitespace-pre-wrap break-words">
              {s.text}
              {live && i === segments.length - 1 && <span className="caret" />}
            </p>
          ) : (
            <button
              key={s.artifact.key}
              type="button"
              onClick={() => onSelect(s.artifact.key)}
              className={`flex min-h-14 w-full max-w-[360px] items-center gap-3 rounded-xl border lg:w-auto bg-surface px-3 py-2.5 text-left ${selectedKey === s.artifact.key ? "border-violet" : "border-edge hover:border-violet/60"}`}
            >
              <span className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg bg-violet-tint text-violet">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="m8 7-5 5 5 5M16 7l5 5-5 5" /></svg>
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-[13px] font-semibold">{s.artifact.filename}</span>
                <span className="text-xs text-faint">
                  {s.artifact.language.toUpperCase()} · {s.artifact.code.split("\n").length} lines
                  {!s.artifact.complete ? " · writing…" : selectedKey === s.artifact.key ? " · showing in preview" : " · open in preview"}
                </span>
              </span>
            </button>
          ),
        )}
        {live && segments.length > 0 && segments[segments.length - 1].type === "artifact" && (
          <span className="flex items-center gap-1.5 text-xs text-faint">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mint" />
            Streaming
          </span>
        )}
      </div>
    </div>
  );
}

const STARTERS: Record<ModeId, string[]> = {
  ui: ["Build a pricing card with three tiers, highlight the middle one", "A responsive login form with inline validation styles"],
  diagram: ["Sequence diagram: browser → Next.js route → Gemini → Supabase", "ER diagram for users, threads, messages and snapshots"],
  spec: ["OpenAPI spec for a todo-list REST API with auth", "JSON schema for a blog post with tags and author"],
};

function EmptyState({ mode, onPick }: { mode: ModeId; onPick: (text: string) => void }) {
  return (
    <div className="m-auto flex max-w-md flex-col items-center gap-3 text-center">
      <Spark size={26} />
      <p className="font-display text-xl font-semibold">What should we make?</p>
      <p className="text-[13px] text-muted">{MODES.find((m) => m.id === mode)?.blurb}. Try one of these:</p>
      <div className="mt-1 flex w-full flex-col gap-2">
        {STARTERS[mode].map((s) => (
          <button key={s} type="button" onClick={() => onPick(s)} className="rounded-xl border border-edge bg-surface px-3.5 py-2.5 text-left text-[13px] text-soft hover:border-violet hover:text-fg">
            {s}
          </button>
        ))}
      </div>
    </div>
  );
}
