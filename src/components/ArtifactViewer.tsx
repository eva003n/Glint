"use client";

import { useEffect, useMemo, useState } from "react";
import type { ArtifactKind } from "@/lib/artifacts";
import { formatJson } from "@/lib/artifacts";
import { htmlSrcDoc, MARKDOWN_STYLE, wrapSanitized } from "@/lib/srcdoc";

export type ViewerArtifact = {
  kind: ArtifactKind;
  language: string;
  code: string;
  complete: boolean;
  filename: string;
};

const KIND_LABEL: Record<ArtifactKind, string> = { html: "HTML", markdown: "Markdown", mermaid: "Mermaid", json: "JSON" };

/** Re-renders a streaming value at most every `ms`, so the iframe isn't rebuilt on every token. */
function useThrottled<T>(value: T, ms: number) {
  const [out, setOut] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setOut(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return out;
}

/** The only place model output becomes rendered markup: always a sandboxed, script-less iframe. */
function SandboxFrame({ srcDoc, title }: { srcDoc: string; title: string }) {
  return (
    <iframe
      title={title}
      // Empty sandbox = every restriction on: no scripts, no same-origin, no forms, no popups, no top navigation.
      sandbox=""
      referrerPolicy="no-referrer"
      srcDoc={srcDoc}
      className="h-full min-h-[420px] w-full flex-1 border-0 bg-white"
    />
  );
}

function MarkdownPreview({ code, filename }: { code: string; filename: string }) {
  const [doc, setDoc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const [{ marked }, DOMPurify] = await Promise.all([import("marked"), import("dompurify")]);
      const html = await marked.parse(code, { async: true });
      const clean = DOMPurify.default.sanitize(html, { USE_PROFILES: { html: true } });
      if (alive) setDoc(wrapSanitized(clean, MARKDOWN_STYLE));
    })();
    return () => {
      alive = false;
    };
  }, [code]);
  return doc ? <SandboxFrame srcDoc={doc} title={`${filename} preview`} /> : <Pending label="Rendering Markdown…" />;
}

let mermaidSeq = 0;

function MermaidPreview({ code, complete, filename }: { code: string; complete: boolean; filename: string }) {
  const [state, setState] = useState<{ doc?: string; error?: string }>({});
  useEffect(() => {
    if (!complete) return;
    let alive = true;
    (async () => {
      try {
        const [{ default: mermaid }, DOMPurify] = await Promise.all([import("mermaid"), import("dompurify")]);
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: "strict",
          theme: "base",
          flowchart: { htmlLabels: false },
          themeVariables: {
            fontFamily: "Inter, system-ui, sans-serif",
            primaryColor: "#EDE9FE",
            primaryBorderColor: "#7C3AED",
            primaryTextColor: "#1F1B2B",
            lineColor: "#5B21B6",
            secondaryColor: "#CCFBF1",
            tertiaryColor: "#FFF1EE",
          },
        });
        const { svg } = await mermaid.render(`glint-mmd-${++mermaidSeq}`, code);
        const clean = DOMPurify.default.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } });
        if (alive) setState({ doc: wrapSanitized(clean, "body{display:flex;justify-content:center;align-items:flex-start;padding:24px}svg{max-width:100%;height:auto}") });
      } catch (e) {
        if (alive) setState({ error: (e as Error).message?.split("\n").slice(0, 3).join(" ") || "Invalid Mermaid syntax." });
      }
    })();
    return () => {
      alive = false;
    };
  }, [code, complete]);

  if (!complete) return <Pending label="Diagram will render when the block finishes streaming…" />;
  if (state.error)
    return (
      <div role="alert" className="m-4 rounded-xl border border-coral-line bg-coral-bg p-3 text-[13px] text-coral-fg">
        <b className="font-semibold">This diagram has a syntax error.</b> Check the Code tab or ask Glint to fix it.
        <div className="mt-1 font-mono text-xs opacity-80">{state.error}</div>
      </div>
    );
  return state.doc ? <SandboxFrame srcDoc={state.doc} title={`${filename} preview`} /> : <Pending label="Rendering diagram…" />;
}

function JsonPreview({ code, complete }: { code: string; complete: boolean }) {
  const pretty = formatJson(code);
  if (!pretty) {
    return complete ? (
      <div className="flex flex-1 flex-col gap-3 p-4">
        <p role="alert" className="rounded-xl border border-coral-line bg-coral-bg p-3 text-[13px] text-coral-fg">
          This JSON doesn&apos;t parse. Showing it as written.
        </p>
        <pre className="scroll-thin flex-1 overflow-auto font-mono text-[12.5px] leading-relaxed text-soft">{code}</pre>
      </div>
    ) : (
      <pre className="scroll-thin flex-1 overflow-auto p-4 font-mono text-[12.5px] leading-relaxed text-soft">{code}</pre>
    );
  }
  return <pre className="scroll-thin flex-1 overflow-auto bg-ink p-4 font-mono text-[12.5px] leading-relaxed text-soft">{pretty}</pre>;
}

function Pending({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-faint">
      <span className="mr-2 h-1.5 w-1.5 animate-pulse rounded-full bg-mint" />
      {label}
    </div>
  );
}

export function CodeView({ code }: { code: string }) {
  const lines = code.split("\n");
  return (
    <pre className="scroll-thin m-0 flex-1 overflow-auto rounded-xl border border-line-2 bg-[#0c0b10] p-4 font-mono text-[12.5px] leading-[1.7] text-soft">
      {lines.map((l, i) => (
        <div key={i} className="flex">
          <span className="w-9 shrink-0 select-none pr-3 text-right text-[#6b6478]">{i + 1}</span>
          <span className="whitespace-pre-wrap break-all">{l || " "}</span>
        </div>
      ))}
    </pre>
  );
}

export function CopyButton({ text, label = "Copy code" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={done ? "Copied" : label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard blocked: nothing useful to do */
        }
      }}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-edge text-soft hover:border-violet hover:text-fg lg:h-9 lg:w-9 lg:rounded-lg"
    >
      {done ? (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></svg>
      )}
    </button>
  );
}

export function Tabs({ tab, onChange }: { tab: "preview" | "code"; onChange: (t: "preview" | "code") => void }) {
  const cls = (t: string) =>
    `h-[38px] flex-1 rounded-[8px] px-3 text-[13px] lg:h-[30px] lg:flex-none lg:rounded-[7px] ${tab === t ? "bg-active font-medium text-fg" : "text-muted hover:text-fg"}`;
  return (
    <div role="tablist" aria-label="Preview view" className="flex flex-1 gap-1 rounded-[11px] border border-line-2 bg-surface-2 p-[3px] lg:flex-none lg:rounded-[10px]">
      <button type="button" role="tab" aria-selected={tab === "preview"} className={cls("preview")} onClick={() => onChange("preview")}>Preview</button>
      <button type="button" role="tab" aria-selected={tab === "code"} className={cls("code")} onClick={() => onChange("code")}>Code</button>
    </div>
  );
}

export function KindBadge({ kind }: { kind: ArtifactKind }) {
  return <span className="rounded-full border border-mint-line bg-mint-tint px-2 py-[3px] text-[11px] text-mint">{KIND_LABEL[kind]}</span>;
}

/** Preview body for one artifact (no header). */
export function ArtifactBody({ artifact, tab }: { artifact: ViewerArtifact; tab: "preview" | "code" }) {
  const code = useThrottled(artifact.code, artifact.complete ? 0 : 350);
  const htmlDoc = useMemo(
    () => (artifact.kind === "html" ? htmlSrcDoc(code, artifact.language) : ""),
    [artifact.kind, artifact.language, code],
  );

  if (tab === "code") return <CodeView code={artifact.code} />;

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-line-2">
      <div className="flex items-center gap-2 border-b border-line-2 bg-surface-2 px-3 py-2 text-xs text-muted">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#5EEAD4" strokeWidth="2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>
        <span className="lg:hidden">Sandboxed · scripts and forms blocked</span>
        <span className="hidden lg:inline">Sandboxed preview · scripts, forms and top-navigation blocked</span>
      </div>
      <div className="flex flex-1 flex-col bg-ink">
        {artifact.kind === "html" && <SandboxFrame srcDoc={htmlDoc} title={`${artifact.filename} preview`} />}
        {artifact.kind === "markdown" && <MarkdownPreview code={code} filename={artifact.filename} />}
        {artifact.kind === "mermaid" && <MermaidPreview code={artifact.code} complete={artifact.complete} filename={artifact.filename} />}
        {artifact.kind === "json" && <JsonPreview code={code} complete={artifact.complete} />}
      </div>
    </div>
  );
}
