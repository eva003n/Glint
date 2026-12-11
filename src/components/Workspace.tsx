"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArtifactBody, CopyButton, KindBadge, Tabs } from "@/components/ArtifactViewer";
import { Logo, Spark } from "@/components/Logo";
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

  // Keep the chat pinned to the bottom while streaming.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streaming]);

  const filtered = threads.filter((t) => t.title.toLowerCase().includes(query.trim().toLowerCase()));
  const visibleMessages: Message[] = streaming !== null ? [...messages, { id: STREAM_ID, role: "assistant", content: streaming, mode }] : messages;
  const tooLong = input.length > LIMITS.messageChars;

  return (
    <div className="flex h-screen min-h-[640px] flex-col">
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-4 border-b border-line bg-panel px-5 py-2.5">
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

      <div className="flex min-h-0 flex-1 flex-wrap lg:flex-nowrap">
        {/* Sidebar */}
        <aside className="flex max-h-[40vh] w-full shrink-0 flex-col gap-3.5 border-b border-line bg-panel px-3 py-4 lg:max-h-none lg:w-[260px] lg:border-b-0 lg:border-r">
          <button
            type="button"
            onClick={() => selectThread(null)}
            disabled={streaming !== null}
            className="flex h-10 items-center justify-center gap-2 rounded-[10px] bg-violet font-semibold text-violet-ink hover:bg-violet-hi disabled:opacity-60"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            New thread
          </button>
          <label className="flex h-9 items-center gap-2 rounded-[10px] border border-line-2 bg-surface-2 px-2.5">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#9A93A8" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search threads" aria-label="Search threads" className="w-full bg-transparent text-[13px] text-fg outline-none placeholder:text-faint" />
          </label>
          <div className="px-1.5 text-[11px] uppercase tracking-[0.08em] text-faint">Threads</div>
          <nav aria-label="Threads" className="scroll-thin -mx-1 flex flex-1 flex-col gap-0.5 overflow-y-auto px-1">
            {filtered.length === 0 && <p className="px-2 py-3 text-[13px] text-faint">{threads.length ? "No matches." : "No threads yet — say hello."}</p>}
            {filtered.map((t) => (
              <div key={t.id} className={`group flex items-center rounded-lg ${t.id === activeId ? "bg-hover" : "hover:bg-surface-2"}`}>
                <button
                  type="button"
                  onClick={() => selectThread(t.id)}
                  aria-current={t.id === activeId ? "page" : undefined}
                  className="flex min-h-11 min-w-0 flex-1 flex-col gap-0.5 px-2.5 py-2 text-left"
                >
                  <span className="truncate text-[13px] text-fg">{t.title}</span>
                  <span className="text-[11px] text-faint">{modeLabel(t.mode)} · {timeAgo(t.updated_at)}</span>
                </button>
                <span className="flex opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100">
                  <button type="button" aria-label={`Rename ${t.title}`} onClick={() => renameThread(t)} className="flex h-8 w-7 items-center justify-center text-faint hover:text-fg">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4Z" /></svg>
                  </button>
                  <button type="button" aria-label={`Delete ${t.title}`} onClick={() => deleteThread(t)} className="mr-1 flex h-8 w-7 items-center justify-center text-faint hover:text-coral">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                  </button>
                </span>
              </div>
            ))}
          </nav>
          <p className="hidden border-t border-line px-1.5 pt-2.5 text-[11px] leading-normal text-faint lg:block">
            Threads sync to your account — open them from any device.
          </p>
        </aside>

        {/* Chat */}
        <main className="flex min-h-[520px] min-w-0 flex-[1_1_420px] flex-col border-line lg:border-r">
          <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
            <h1 className="min-w-[160px] flex-1 truncate font-display text-[17px] font-semibold">{activeThread?.title ?? "New thread"}</h1>
            <div role="tablist" aria-label="Assistant mode" className="flex gap-1 rounded-[10px] border border-line-2 bg-surface-2 p-[3px]">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="tab"
                  aria-selected={mode === m.id}
                  title={m.blurb}
                  onClick={() => setMode(m.id)}
                  disabled={streaming !== null}
                  className={`h-[30px] rounded-[7px] px-3 text-[13px] ${mode === m.id ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div ref={scrollRef} className="scroll-thin flex flex-1 flex-col gap-5 overflow-y-auto px-5 py-6" aria-live="polite">
            {loadingThread && <p className="text-[13px] text-faint">Loading thread…</p>}
            {!loadingThread && visibleMessages.length === 0 && <EmptyState mode={mode} onPick={(t) => setInput(t)} />}
            {visibleMessages.map((m) =>
              m.role === "user" ? (
                <div key={m.id} className="max-w-[80%] self-end whitespace-pre-wrap break-words rounded-[14px_14px_4px_14px] border border-edge bg-hover px-3.5 py-3 leading-relaxed">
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
                  }}
                />
              ),
            )}
            {error && (
              <div role="alert" className="flex items-start gap-3 rounded-xl border border-coral-line bg-coral-bg px-3.5 py-3 leading-normal">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#FF8A7A" strokeWidth="2" strokeLinecap="round" aria-hidden="true" className="mt-0.5 shrink-0"><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 2 18a2 2 0 0 0 1.7 3h16.6a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></svg>
                <p className="flex-1 text-[13px] text-coral-fg">{error}</p>
                {lastFailed && (
                  <button type="button" onClick={() => send(lastFailed)} className="h-8 rounded-lg border border-coral-line px-3 text-[13px] text-coral hover:bg-coral-line/40">
                    Retry
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Composer */}
          <form
            className="px-5 pb-4 pt-3"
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
                className="scroll-thin max-h-48 resize-none bg-transparent text-sm leading-normal text-fg outline-none placeholder:text-faint"
              />
              <div className="flex items-center gap-2">
                {dictation.supported && (
                  <button
                    type="button"
                    aria-label={dictation.listening ? "Stop dictation" : "Dictate with voice"}
                    aria-pressed={dictation.listening}
                    onClick={dictation.toggle}
                    className={`flex h-10 w-10 items-center justify-center rounded-[10px] border ${dictation.listening ? "border-mint bg-mint-tint text-mint" : "border-edge text-soft hover:text-fg"}`}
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
                  <button type="button" onClick={stop} aria-label="Stop generating" className="flex h-10 w-10 items-center justify-center rounded-[10px] border border-edge text-soft hover:text-fg">
                    <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" /></svg>
                  </button>
                ) : (
                  <button type="submit" aria-label="Send message" disabled={!input.trim() || tooLong} className="flex h-10 w-10 items-center justify-center rounded-[10px] bg-violet text-violet-ink hover:bg-violet-hi disabled:opacity-50">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
                  </button>
                )}
              </div>
            </div>
          </form>
        </main>

        {/* Preview */}
        <section aria-label="Artifact preview" className="flex min-h-[520px] min-w-0 flex-[1_1_480px] flex-col bg-panel">
          <div className="flex flex-wrap items-center gap-2.5 border-b border-line px-4 py-3">
            {selected ? (
              <>
                <span className="font-mono text-[13px]">{selected.filename}</span>
                <KindBadge kind={selected.kind} />
                {!selected.complete && <span className="text-xs text-mint">writing…</span>}
              </>
            ) : (
              <span className="text-[13px] text-faint">Preview</span>
            )}
            <div className="flex-1" />
            {selected && (
              <>
                <Tabs tab={tab} onChange={setTab} />
                <CopyButton text={selected.code} />
                <button
                  type="button"
                  onClick={() => (shareOpen ? setShareOpen(false) : createShare())}
                  disabled={!selected.complete || selected.key.startsWith(STREAM_ID)}
                  className="flex h-9 items-center gap-1.5 rounded-lg border border-violet px-3 text-[13px] font-medium text-violet hover:bg-violet-tint disabled:opacity-50"
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></svg>
                  Share snapshot
                </button>
              </>
            )}
          </div>

          {shareOpen && selected && (
            <div className="mx-4 mt-3 flex flex-col gap-2.5 rounded-xl border border-edge bg-surface-2 p-3.5">
              {shareBusy && <p className="text-[13px] text-muted">Creating link…</p>}
              {shareError && <p role="alert" className="text-[13px] text-coral">{shareError}</p>}
              {share && (
                <>
                  <p className="font-semibold">Read-only link created</p>
                  <p className="text-[13px] leading-normal text-muted">
                    Anyone with this link can view this artifact — no sign-in, and they can&apos;t see the rest of the thread.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <input readOnly value={share.url} aria-label="Snapshot link" onFocus={(e) => e.target.select()} className="h-9 min-w-[200px] flex-1 rounded-lg border border-edge bg-ink px-2.5 font-mono text-xs text-fg" />
                    <CopyLink url={share.url} />
                    <a href={share.url} target="_blank" rel="noopener noreferrer" className="flex h-9 items-center rounded-lg border border-edge px-3 text-[13px] text-soft hover:text-fg">Open</a>
                    <button type="button" onClick={revokeShare} className="h-9 rounded-lg border border-edge px-3 text-[13px] text-soft hover:border-coral hover:text-coral">Revoke</button>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="flex min-h-0 flex-1 flex-col p-4">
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
      className="h-9 rounded-lg bg-violet px-3.5 text-[13px] font-semibold text-violet-ink hover:bg-violet-hi"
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
    <div className="flex max-w-[92%] gap-3">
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
              className={`flex max-w-[360px] items-center gap-3 rounded-xl border bg-surface px-3 py-2.5 text-left ${selectedKey === s.artifact.key ? "border-violet" : "border-edge hover:border-violet/60"}`}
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
