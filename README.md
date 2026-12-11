# Glint — Talk it through. Watch it render.

Glint is a multi-session AI engineering workspace. You chat with a streaming LLM on the left, and whatever it produces renders live on the right: HTML/CSS components, Mermaid diagrams, Markdown docs and JSON/API specs. Every artifact can be shared as a read-only public snapshot.


- **Live demo:** `https://<your-app>.vercel.app` _(add after deploying)_
- **Design file:** [Glint design canvas](https://claude.ai/artifact/YEXHChKYuQyp5JSutBAMmu)

---

## Features

| Brief requirement | How Glint does it |
|---|---|
| Sign-up / sign-in | Supabase Auth (email + password, email confirmation). `src/proxy.ts` refreshes the session and sends signed-out visitors to `/login`. |
| Multiple saved threads across devices | `threads` and `messages` tables in Postgres. The sidebar lists, searches, renames and deletes threads. `/?t=<id>` deep-links to a thread. |
| Token-by-token streaming | `POST /api/chat` opens a Gemini (or Groq) SSE stream on the server and forwards plain-text deltas through a `ReadableStream`. A stop button aborts the stream. |
| Switchable assistant modes | **UI Builder** (HTML/CSS), **Diagrammer** (Mermaid), **API Spec** (JSON/OpenAPI). Each mode has its own system prompt in `src/lib/modes.ts`. |
| Optional voice dictation | Web Speech API (`src/components/useDictation.ts`). The mic button only appears in browsers that support it. |
| Detect structured output | `src/lib/artifacts.ts` parses fenced blocks (`html`, `css`, `svg`, `markdown`, `mermaid`, `json`). It handles partially streamed fences too. |
| Live preview pane | Preview and Code tabs, a copy button and line numbers. Renders in a **sandboxed iframe** (details below). |
| Share Snapshot | Freezes one artifact into `snapshots` and returns `/s/<24-hex id>`. The link opens while signed out. The owner can revoke it. |
| Auth, limits and errors | 4,000-character message limit (enforced in the UI and on the server). Rate limit of 8 messages per minute per user, counted in the DB. Quota, credential and outage errors from the provider are shown as friendly messages with a Retry button. |
| Cross-user isolation | Postgres Row Level Security on every table. Verified with `pnpm test:isolation`. |

## Architecture

```
Browser (React client components)
  │  fetch /api/*  (cookies carry the Supabase session)
  ▼
Next.js 16 route handlers  ──── server-only ────►  Gemini / Groq  (API key lives here only)
  │  @supabase/ssr client bound to the user's JWT
  ▼
Supabase Postgres  (RLS: user_id = auth.uid() on threads, messages, snapshots)
```

- **Streaming protocol:** the response body is raw UTF-8 text. If the provider fails *mid-stream*, the server appends `\u0000{"error": "..."}` so the client can show what went wrong without losing the partial answer. The server keeps the partial answer too.
- **Secret isolation:** `src/lib/ai.ts` imports `server-only`, so importing it from client code fails the build. Keys have no `NEXT_PUBLIC_` prefix. `grep` over `.next/static` finds no key or provider URL.
- **Public snapshots:** there is **no** public `SELECT` policy on `snapshots`. Anonymous visitors call `get_snapshot(share_id)`, a `security definer` function that returns only the one row whose 96-bit random id matches. So the public key can't list or enumerate snapshots.

### XSS-safe preview

Model output is untrusted. It is only ever rendered inside an iframe like this:

```html
<iframe sandbox="" srcdoc="…">
```

1. **`sandbox=""`** turns on every restriction: no scripts, no same-origin access to Glint's cookies or storage, no forms, no popups, no top navigation.
2. **A CSP meta tag is injected first** (`default-src 'none'; style-src 'unsafe-inline'; img-src data: https: …`). Even without the sandbox, scripts, fetches and frames would stay blocked.
3. **`<meta http-equiv>` tags in model HTML are stripped**, so the model can't add a refresh redirect or a competing policy.
4. **Markdown** goes through `marked`, then `DOMPurify`. **Mermaid** renders with `securityLevel: "strict"` and `htmlLabels: false`, and its SVG goes through `DOMPurify`. Both then land in the same sandboxed iframe.
5. **JSON and the Code tab** are rendered as React text nodes, which are escaped automatically.

## Getting started

### 1. Prerequisites

- Node.js 20.9+ (developed on Node 24)
- A free [Supabase](https://supabase.com) project
- A free [Google AI Studio](https://aistudio.google.com/apikey) API key (or a [Groq](https://console.groq.com/keys) key)

### 2. Install

```bash
git clone --depth 1 https://github.com/eva003n/Glint.git
cd Glint
pnpm install
cp .env.example .env.local   # then fill it in
```

### 3. Database

The schema lives in [`supabase/migrations/`](supabase/migrations/). It creates the tables, the Row Level Security policies and the `get_snapshot` function. Apply it with **one** of the options below.

**Option A: Supabase CLI (recommended).** The CLI is a dev dependency, so `pnpm install` has already installed it.

```bash
pnpm exec supabase login                            # opens the browser; stores a token in ~/.supabase
pnpm exec supabase link --project-ref <project-ref>  # the ref is in your dashboard URL; asks for the DB password
pnpm exec supabase migration list                   # optional: shows which migrations are applied remotely
pnpm exec supabase db push                          # applies every migration not yet applied
```

`db push` remembers what it has applied. When a new file appears in `supabase/migrations/`, run `pnpm exec supabase db push` again to apply it.

**Option B: SQL Editor.** Open your Supabase project → **SQL Editor**. Paste [`supabase/migrations/20261210000000_init.sql`](supabase/migrations/20261210000000_init.sql) and run it. Do this only on a fresh project. Migrations applied this way aren't recorded, so don't switch to `db push` later on the same project.

> **Troubleshooting:** the error `function gen_random_bytes(integer) does not exist` means the migration is calling `pgcrypto` without its schema. On Supabase, `pgcrypto` lives in the `extensions` schema, so the migration calls `extensions.gen_random_bytes(...)`. Pull the latest migration and push again.
>
> `supabase link` writes local state to `supabase/.temp/` (project ref, pooler URL). That folder is git-ignored. Don't commit it.

Then go to **Authentication → URL Configuration**:

- **Site URL:** `http://localhost:3000` (change it to your Vercel URL after deploying)
- **Redirect URLs:** add `http://localhost:3000/auth/confirm` and `https://<your-app>.vercel.app/auth/confirm`

### 4. Run

```bash
pnpm dev        # http://localhost:3000
pnpm test       # unit tests (parser, SSE reassembly, sandbox document)
pnpm lint
pnpm build
```

### 5. Deploy to Vercel
1. Push the repository to a **public** GitHub repo.
2. In Vercel, choose **New Project** and import the repo. The framework is detected automatically.
3. Add the environment variables from `.env.example`: both `NEXT_PUBLIC_SUPABASE_*` values, `AI_PROVIDER` and `GEMINI_API_KEY`. Leave out the `TEST_USER_*` ones.
4. Deploy. Then add the Vercel URL to Supabase's Site URL and Redirect URLs (step 3).

`/api/chat` sets `maxDuration = 60` so long generations keep streaming within Vercel's limit.

## Project structure

```
src/
  app/
    page.tsx                 workspace (server: auth gate + initial threads/messages)
    login/                   sign in / create account
    auth/confirm, signout/   email confirmation + sign-out handlers
    s/[shareId]/             public read-only snapshot page
    api/chat/                streaming LLM route
    api/threads/[id]/        thread CRUD
    api/snapshots/[shareId]/ create / revoke share links
  components/                Workspace, ArtifactViewer, AuthForm, SnapshotView, Logo, useDictation
  lib/
    ai.ts                    server-only Gemini/Groq streaming + SSE parser + error mapping
    artifacts.ts             fenced-block detection (stream-tolerant)
    srcdoc.ts                sandbox document + CSP
    modes.ts, limits.ts
    supabase/                server, browser and proxy clients
  proxy.ts                   session refresh + route protection (Next 16's middleware)
supabase/migrations/         SQL schema + RLS
scripts/isolation-check.mjs  live cross-user RLS test
tests/                       Vitest unit tests
TESTING.md                   XSS + auth isolation test notes
```

## Tests

- `pnpm test`: 17 unit tests. They cover partial-fence handling, the language → renderer map, SSE events split across network chunks (including a split multi-byte character), provider error mapping, and the sandbox document (CSP order, meta stripping, `</style>` break-out).
- `pnpm test:isolation`: runs against your real Supabase project with two test accounts. It proves user B can't read, rename, delete or post into user A's threads, can't spoof `user_id`, can't revoke A's snapshots, and that signed-out visitors can open a snapshot link but can't list anything.
- [`TESTING.md`](TESTING.md) has the manual XSS and auth test steps and the results.

## Design

The UI was designed before it was built, in the [Glint design canvas](https://claude.ai/artifact/YEXHChKYuQyp5JSutBAMmu). The canvas has six frames, a desktop and a mobile version of each screen: the workspace, sign in / sign up, and the public snapshot. The images below are renders of those frames, saved in [`docs/screenshots/`](docs/screenshots/) with a `desktop-` or `mobile-` prefix. They show the design, not the deployed app.

The app uses the desktop layout at 1024 px and wider (Tailwind's `lg` breakpoint) and the mobile layout below that.

### Desktop

#### Workspace: chat + live preview (1440 × 900)

A three-column layout. On the left is the thread list with search. In the middle is the chat, with a mode switcher (UI Builder, Diagrammer, API Spec), a streaming reply and the composer. On the right is the artifact pane, with Preview and Code tabs, copy and Share snapshot.

![Workspace with live preview](docs/screenshots/desktop-workspace.png)

| Code tab | Share snapshot panel |
|---|---|
| ![Code tab with line numbers](docs/screenshots/desktop-workspace-code-tab.png) | ![Read-only link created panel](docs/screenshots/desktop-workspace-share.png) |
| **Provider error with Retry** | **Voice dictation on** |
| ![Free-tier limit error with Retry button](docs/screenshots/desktop-workspace-error.png) | ![Mic button active](docs/screenshots/desktop-workspace-dictation.png) |

#### Sign in / Sign up (1280 × 800)

The brand panel with the three modes is on the left. The auth form is on the right, with a tab for each of sign in and create account.

| Sign in | Create account |
|---|---|
| ![Sign in](docs/screenshots/desktop-sign-in.png) | ![Create account](docs/screenshots/desktop-sign-up.png) |

#### Public snapshot, signed out (1440 × 860)

The read-only page that a `/s/<id>` link opens. It shows one frozen artifact with Preview and Code tabs and a "Try Glint free" call to action.

| Preview | Code |
|---|---|
| ![Public snapshot preview](docs/screenshots/desktop-public-snapshot.png) | ![Public snapshot code](docs/screenshots/desktop-public-snapshot-code.png) |

### Mobile (390 × 844)

On a phone the workspace shows one pane at a time. The top bar has a menu button, the thread title and mode, and a **Chat / Preview** switch. A dot on Preview means a new artifact is ready. Tapping an artifact card in the chat also opens it in Preview. The thread list, search, account and sign-out move into a drawer that slides in from the left. Share snapshot opens as a bottom sheet. Every control is at least 44 px tall, and text inputs use 16 px type so iOS doesn't zoom in when you tap them.

| Chat | Preview | Code |
|---|---|---|
| ![Mobile chat view](docs/screenshots/mobile-workspace-chat.png) | ![Mobile preview view](docs/screenshots/mobile-workspace-preview.png) | ![Mobile code tab](docs/screenshots/mobile-workspace-code.png) |
| **Threads drawer** | **Share sheet** | **Provider error with Retry** |
| ![Threads drawer with account and sign out](docs/screenshots/mobile-threads-drawer.png) | ![Share snapshot bottom sheet](docs/screenshots/mobile-share-sheet.png) | ![Free-tier limit error](docs/screenshots/mobile-workspace-error.png) |
| **Voice dictation on** | **Sign in** | **Create account** |
| ![Mic button active](docs/screenshots/mobile-workspace-dictation.png) | ![Mobile sign in](docs/screenshots/mobile-sign-in.png) | ![Mobile create account](docs/screenshots/mobile-sign-up.png) |
| **Public snapshot** | **Public snapshot, code** | |
| ![Mobile public snapshot](docs/screenshots/mobile-public-snapshot.png) | ![Mobile public snapshot code](docs/screenshots/mobile-public-snapshot-code.png) | |

### Design tokens

| Role | Value |
|---|---|
| Background / surface / raised | `#0F0E13` · `#141219` · `#1B1923` |
| Borders | `#26222F` · `#332E3F` |
| Text / secondary / muted | `#EEEBF3` · `#A49DB3` · `#6B6478` |
| Accent (UI Builder, primary actions) | `#A78BFA` |
| Diagrammer / success | `#5EEAD4` |
| API Spec / info | `#7C9CFF` |
| Error | `#FF8A7A` |
| Selected tab fill | `#342D48` |
| Type | Space Grotesk (brand, headings) · Inter (UI) · JetBrains Mono (code) |
| Radii | 8px controls · 10–12px cards and inputs · 999px pills |

The logo is a four-point violet spark on a dark rounded tile (`src/app/icon.svg`). Each mode has its own color for its icon: violet for UI Builder, teal for Diagrammer and blue for API Spec.

## Known limits

- The per-user rate limit (8 messages per minute) is a simple DB count, not a token bucket. The provider's own free-tier quota still applies on top and shows up as a friendly error.
- Chat history sent to the model is capped at the last 20 messages. Very long threads lose early context.
- Mermaid diagrams render only once their code block has finished streaming, because partial Mermaid code is usually invalid. HTML, Markdown and JSON update live, throttled to about every 350 ms.
- The sandbox blocks JavaScript on purpose, so generated components that need JS (carousels, toggles) show their static state only.
- Voice dictation depends on the browser (Chrome/Edge yes, Firefox no). The button is hidden where it isn't supported.
- A missing or revoked snapshot shows the "not available" page. Because the page is streamed, the HTTP status can still be 200.
- Share links are revoked per session in the UI. There is no "manage all my links" page yet. Deleting a thread keeps its snapshots (`thread_id` becomes `NULL`).

## Credits

Built with Next.js, Supabase, Google Gemini API / Groq, Tailwind CSS, marked, DOMPurify and Mermaid. Fonts: Inter, Space Grotesk, JetBrains Mono (Google Fonts, OFL). The name, logo and visual design are original to this project.
