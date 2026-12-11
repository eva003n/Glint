/**
 * Builds the srcdoc for the preview iframe.
 *
 * Defence in depth against XSS from model output:
 *  1. The iframe is rendered with sandbox="" (no allow-scripts, no allow-same-origin,
 *     no forms, no popups, no top navigation). Scripts cannot run at all.
 *  2. A strict CSP meta tag is injected first: default-src 'none', so even if the sandbox
 *     attribute were stripped, scripts, frames, fetches and external loads stay blocked.
 *  3. A <base target="_blank"> keeps any link from navigating the preview itself.
 */
export const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob: https:; font-src data:; media-src data: https:; form-action 'none'; base-uri 'none'";

const HEAD = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><meta name="viewport" content="width=device-width, initial-scale=1"><base target="_blank">`;

const BASE_STYLE = `<style>html,body{margin:0}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px;box-sizing:border-box}</style>`;

export function htmlSrcDoc(code: string, language = "html") {
  if (language === "css") {
    // A bare stylesheet: show it against a small specimen so it has something to style.
    return `<!doctype html><html><head>${HEAD}${BASE_STYLE}<style>${code.replace(/<\/style/gi, "<\\/style")}</style></head><body><h1>Heading</h1><p>Paragraph with <a href="#">a link</a>.</p><button>Button</button></body></html>`;
  }
  // Strip any <meta http-equiv> (refresh redirects, competing CSP) the model may have written,
  // then put our CSP before everything else so it is the first policy the browser sees.
  const body = code.replace(/<meta\b[^>]*http-equiv[^>]*>/gi, "");
  return `<!doctype html><html><head>${HEAD}${BASE_STYLE}</head><body>${body}</body></html>`;
}

/** Wraps already-sanitized markup (markdown HTML, mermaid SVG) in the same locked-down document. */
export function wrapSanitized(markup: string, extraStyle = "") {
  return `<!doctype html><html><head>${HEAD}${BASE_STYLE}<style>${extraStyle}</style></head><body>${markup}</body></html>`;
}

export const MARKDOWN_STYLE = `body{color:#1f1b2b;line-height:1.6;max-width:760px;margin:0 auto}pre{background:#f3f1f8;padding:12px;border-radius:8px;overflow:auto}code{font-family:ui-monospace,Menlo,monospace;font-size:.9em}table{border-collapse:collapse}td,th{border:1px solid #ddd;padding:6px 10px}img{max-width:100%}`;
