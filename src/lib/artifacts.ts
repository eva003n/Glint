export type ArtifactKind = "html" | "markdown" | "mermaid" | "json";

export type Artifact = {
  /** Stable within a message: `${messageId}:${index}` */
  key: string;
  kind: ArtifactKind;
  /** Language tag as written by the model (html, css, svg, md, mermaid, json…). */
  language: string;
  code: string;
  /** False while the closing fence hasn't streamed in yet. */
  complete: boolean;
  filename: string;
};

export type Segment = { type: "text"; text: string } | { type: "artifact"; artifact: Artifact };

const LANG_TO_KIND: Record<string, ArtifactKind> = {
  html: "html",
  htm: "html",
  css: "html",
  svg: "html",
  xml: "html",
  markdown: "markdown",
  md: "markdown",
  mermaid: "mermaid",
  mmd: "mermaid",
  json: "json",
  jsonc: "json",
};

const EXT: Record<ArtifactKind, string> = { html: "html", markdown: "md", mermaid: "mmd", json: "json" };

export function kindForLanguage(lang: string): ArtifactKind | null {
  return LANG_TO_KIND[lang.trim().toLowerCase()] ?? null;
}

/**
 * Splits assistant text into prose and renderable artifacts.
 * Tolerates partial streams: an opening fence with no closing fence yet becomes an
 * incomplete artifact, and a trailing lone "`" or "``" (a fence still arriving) is held back
 * so the user never sees half a fence flash in the chat.
 */
export function parseSegments(text: string, messageId = "m"): Segment[] {
  const segments: Segment[] = [];
  const lines = text.split("\n");
  let prose: string[] = [];
  let i = 0;
  let index = 0;

  const flushProse = () => {
    const joined = prose.join("\n");
    if (joined.trim()) segments.push({ type: "text", text: joined.trim() });
    prose = [];
  };

  while (i < lines.length) {
    const open = /^\s*(`{3,}|~{3,})\s*([\w+-]*)\s*$/.exec(lines[i]);
    if (!open) {
      prose.push(lines[i]);
      i++;
      continue;
    }
    const fence = open[1];
    const lang = open[2] || "text";
    const body: string[] = [];
    let j = i + 1;
    let closed = false;
    while (j < lines.length) {
      if (lines[j].trim().startsWith(fence[0].repeat(fence.length)) && lines[j].trim().replace(/[`~]/g, "") === "") {
        closed = true;
        break;
      }
      body.push(lines[j]);
      j++;
    }
    const kind = kindForLanguage(lang);
    const code = body.join("\n");
    if (kind) {
      flushProse();
      segments.push({
        type: "artifact",
        artifact: {
          key: `${messageId}:${index}`,
          kind,
          language: lang.toLowerCase(),
          code,
          complete: closed,
          filename: `artifact-${index + 1}.${lang.toLowerCase() === "css" ? "css" : EXT[kind]}`,
        },
      });
      index++;
    } else {
      // Non-renderable code (e.g. bash): keep it as prose so nothing is lost.
      prose.push(lines[i], ...body);
      if (closed) prose.push(lines[j]);
    }
    i = closed ? j + 1 : lines.length;
  }

  // Hold back a partially-streamed fence marker at the very end.
  if (prose.length) {
    const last = prose[prose.length - 1];
    if (/^\s*`{1,2}$/.test(last) || /^\s*`{3,}[\w+-]*$/.test(last)) prose.pop();
  }
  flushProse();
  return segments;
}

export function artifactsOf(text: string, messageId: string): Artifact[] {
  return parseSegments(text, messageId).flatMap((s) => (s.type === "artifact" ? [s.artifact] : []));
}

/** Pretty-prints JSON when valid; returns null when the JSON is (still) invalid. */
export function formatJson(code: string): string | null {
  try {
    return JSON.stringify(JSON.parse(code), null, 2);
  } catch {
    return null;
  }
}
