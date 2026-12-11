import "server-only";

/**
 * Server-only LLM access. API keys are read from process.env here and nowhere else;
 * this module cannot be imported into a client component ("server-only" fails the build).
 *
 * Supports Google Gemini (default) and Groq, both free tiers, both streamed over SSE.
 */

export type ChatTurn = { role: "user" | "assistant"; content: string };

export class ProviderError extends Error {
  constructor(
    public status: number,
    public userMessage: string,
    detail?: string,
  ) {
    super(detail ?? userMessage);
  }
}

type Provider = "gemini" | "groq";

function provider(): Provider {
  return process.env.AI_PROVIDER === "groq" ? "groq" : "gemini";
}

export function providerLabel() {
  return provider() === "groq"
    ? `Groq · ${process.env.GROQ_MODEL || "openai/gpt-oss-120b"}`
    : `Gemini · ${process.env.GEMINI_MODEL || "gemini-3.5-flash"}`;
}

/** Maps an upstream HTTP status to a message that is safe and useful to show the user. */
export function mapProviderStatus(status: number): ProviderError {
  if (status === 429)
    return new ProviderError(429, "The free-tier limit for the AI provider was reached. Wait about a minute and try again.");
  if (status === 401 || status === 403)
    return new ProviderError(502, "The AI provider rejected the server's credentials. The site owner needs to check the API key.");
  if (status === 400 || status === 413)
    return new ProviderError(400, "The AI provider couldn't process that request. Try a shorter or simpler message.");
  if (status === 404)
    return new ProviderError(502, "The configured AI model isn't available. The site owner needs to update GEMINI_MODEL or GROQ_MODEL.");
  return new ProviderError(502, "The AI provider is unavailable right now. Please try again shortly.");
}

/**
 * Reads an SSE byte stream and yields each `data:` payload.
 * Buffers across chunk boundaries, so a JSON event split over two network packets is
 * reassembled before parsing (the "partial streamed tokens" case).
 */
export async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line.startsWith("data:")) yield line.slice(5).trimStart();
      }
    }
    buffer += decoder.decode();
    const last = buffer.replace(/\r$/, "");
    if (last.startsWith("data:")) yield last.slice(5).trimStart();
  } finally {
    reader.releaseLock();
  }
}

/**
 * Opens a streaming completion. Resolves only once the provider has answered with 2xx,
 * so callers can still turn quota / auth errors into a proper HTTP error response.
 * The returned generator yields plain text deltas.
 */
export async function openCompletionStream(opts: {
  system: string;
  history: ChatTurn[];
  signal?: AbortSignal;
}): Promise<AsyncGenerator<string>> {
  return provider() === "groq" ? openGroq(opts) : openGemini(opts);
}

async function openGemini({ system, history, signal }: { system: string; history: ChatTurn[]; signal?: AbortSignal }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new ProviderError(500, "The server has no AI provider key configured.");
  const model = process.env.GEMINI_MODEL || "gemini-3.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: history.map((t) => ({ role: t.role === "assistant" ? "model" : "user", parts: [{ text: t.content }] })),
        generationConfig: { temperature: 0.6, maxOutputTokens: 8192 },
      }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ProviderError(502, "Couldn't reach the AI provider. Check your connection and try again.");
  }
  if (!res.ok || !res.body) throw mapProviderStatus(res.status);

  const body = res.body;
  return (async function* () {
    for await (const data of sseData(body)) {
      let evt: { candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[]; error?: { code?: number } };
      try {
        evt = JSON.parse(data);
      } catch {
        continue; // keep-alive or malformed line; skip rather than crash the stream
      }
      if (evt.error) throw mapProviderStatus(evt.error.code ?? 500);
      const parts = evt.candidates?.[0]?.content?.parts ?? [];
      for (const p of parts) if (p.text) yield p.text;
      if (evt.candidates?.[0]?.finishReason === "SAFETY") yield "\n\n_(Response stopped by the provider's safety filter.)_";
    }
  })();
}

async function openGroq({ system, history, signal }: { system: string; history: ChatTurn[]; signal?: AbortSignal }) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new ProviderError(500, "The server has no AI provider key configured.");
  const model = process.env.GROQ_MODEL || "openai/gpt-oss-120b";

  let res: Response;
  try {
    res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.6,
        max_tokens: 8192,
        messages: [{ role: "system", content: system }, ...history],
      }),
      signal,
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ProviderError(502, "Couldn't reach the AI provider. Check your connection and try again.");
  }
  if (!res.ok || !res.body) throw mapProviderStatus(res.status);

  const body = res.body;
  return (async function* () {
    for await (const data of sseData(body)) {
      if (data === "[DONE]") return;
      try {
        const evt = JSON.parse(data) as { choices?: { delta?: { content?: string } }[] };
        const t = evt.choices?.[0]?.delta?.content;
        if (t) yield t;
      } catch {
        continue;
      }
    }
  })();
}
