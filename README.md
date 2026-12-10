# FrontNX

A configurable chat frontend for LLM servers (e.g. LM Studio) built with [Nuxt 3](https://nuxt.com) and [Nuxt UI](https://ui.nuxt.com).

Each conversation session is persisted to a unique markdown file with front-matter metadata (model, service, timestamp).

<img width="1253" height="855" alt="FrontNX" src="https://github.com/user-attachments/assets/12773325-dd78-4843-ab9f-d73d103972b6" />

## Architecture

```
pages / components
      ↓
composables        (Vue reactivity bridges)
      ↓
services           (API calls, markdown formatting)
      ↓
repositories       (persistence abstraction)
      ↓
server/api         (Nitro routes for file I/O, LM proxy)
```

## Requirements

- Node.js >= 20.19
- An LLM server exposing an OpenAI-compatible API (LM Studio, llama-swap, llama.cpp, vLLM, Ollama, …)

## Setup

```bash
npm install
```

Copy [.env.example](.env.example) to `.env` in the project root and fill in your values:

```bash
cp .env.example .env
```

| Variable | Default | Description |
|---|---|---|
| `HOST` | `0.0.0.0` | Server bind address |
| `PORT` | `3001` | Server port |
| `LLM_SERVER_BASE_URL` | — | **Complete API root** of the LLM server. The app appends `models` and `chat/completions` to it, so include the API version prefix: `http://host:1234/api/v0/` (LM Studio) or `http://host:8080/v1/` (llama-swap, llama.cpp, Ollama). Trailing slash optional. |
| `LLM_SERVER_NAME` | — | Display name shown in UI and saved to session files |
| `CHAT_REQUEST_TIMEOUT_MS` | `900000` | Request timeout in ms (15 minutes) |
| `LLM_SYSTEM_PROMPT` | *(empty)* | Extra instructions appended to the built-in system prompt |
| `MAX_IMAGE_DISPLAY_BYTES` | `10485760` (10 MB) | Image rendering cap — larger images show a warning instead of rendering inline |
| `MAX_SESSION_FILE_BYTES` | `26214400` (25 MB) | Session file write cap — rejects writes that would exceed this |
| `MAX_PROXY_BODY_BYTES` | `10485760` (10 MB) | LM proxy request body cap — rejects requests that would exceed this |
| `MAX_PDF_FILE_BYTES` | `20971520` (20 MB) | PDF upload cap (enforced while the body streams in) |
| `MAX_PDF_TEXT_CHARS` | `40000` | Extracted PDF text cap per document; longer text is truncated |
| `MAX_PDF_PAGES` | `200` | PDF page count cap; larger documents are rejected |

## Development

```bash
npm run dev
```

Opens at `http://localhost:3001`.

## Build

```bash
npm run build
node build/server/index.mjs
```

Produces a production build in `build/`.

The `.env` file is loaded automatically by both `npm run dev` (via Nuxt) and `frontnx.sh` (via `source`).

## Standalone Binary (All Platforms)

A single-file executable can be built using Node.js SEA (Single Executable Applications). No Node.js runtime is required on the target machine.

```bash
npm run build:sea
```

Produces a binary in `build/`:

| Platform | Binary |
|---|---|
| Linux / macOS | `build/frontnx` |
| Windows | `build/frontnx.exe` |

The `public/` directory with static assets is already inside `build/`.

### Distribution

The entire `build/` directory can be copied as-is. Contents:

```
build/
├── frontnx            (or frontnx.exe on Windows)
├── public/            (static assets — required)
├── server/            (Nitro server — not needed by the binary)
└── .sea/              (intermediate build — not needed)
```

Place a `.env` file alongside the binary on the target:

```
build/
├── frontnx
├── public/
└── .env               (create this)
```

### Usage

```bash
cd build
./frontnx              # Linux / macOS
frontnx.exe            # Windows
```

The browser opens once the server is listening. Environment variables are loaded from `.env` in the working directory.

### Running more than once

Starting the binary while an instance is already running replaces it: the new
process asks the old one to shut down over a token-authenticated handshake and
takes over the port once it is free.

It only ever stops a process it can identify as FrontNX. When the port is held by
something else, it reports the port (and the PID, if a previous instance left a
record) and exits without touching it. To run two instances side by side, give
each its own port:

```bash
PORT=3002 ./frontnx
```

The handshake depends on a token the binary writes for itself, so `npm run dev`
and `node build/server/index.mjs` are unaffected and still fail with
`EADDRINUSE` when the port is taken.

### Build via CI

GitHub Releases are built automatically when pushing a tag matching `v*`:

```bash
git tag v1.0.0
git push origin v1.0.0
```

Downloads include the binary, `public/`, `.env`, and `README.md`:

- `frontnx-linux-x64.tar.gz`
- `frontnx-macos-arm64.tar.gz`
- `frontnx-win-x64.zip`

### Notes

- The binary is **OS and architecture-specific** — build on the same platform you deploy to. Cross-compilation is not supported by SEA.
- Run `npm run build:sea` locally, or use the CI workflow for automated builds.

### Linux Desktop Icon

A `.desktop` file is included at `frontnx.desktop` in the repo. To install a launcher for your binary:

```bash
# Copy the icon
mkdir -p ~/.local/share/icons/hicolor/scalable/apps
cp assets/icons/frontnx.svg ~/.local/share/icons/hicolor/scalable/apps/

# Copy and tweak the desktop entry
cp frontnx.desktop ~/.local/share/applications/
# Edit ~/.local/share/applications/frontnx.desktop so that:
#   - Exec points to your binary's directory
#   - Icon path points to the SVG above
# (Or use the absolute path: Icon=/home/you/.local/share/icons/hicolor/scalable/apps/frontnx.svg)

# Update the desktop database
update-desktop-database ~/.local/share/applications/
```

FrontNX will then appear in your application menu.

## Tests

```bash
# Watch mode
npm run test

# Single run
npm run test:run

# With coverage
npm run test:coverage
```

Vitest is configured with `@nuxt/test-utils` and `happy-dom`.

## Project Structure

```
.
├── app.vue                    # App entry
├── nuxt.config.ts             # Nuxt configuration
├── vitest.config.ts           # Vitest configuration
├── package.json
├── types/                     # TypeScript interfaces
│   ├── model.ts
│   ├── chat.ts
│   ├── config.ts
│   └── index.ts
├── services/                  # Business logic & API calls
│   ├── lm-studio.service.ts
│   └── session.service.ts
├── repositories/              # Persistence layer
│   ├── session.repository.ts
│   └── session-fs.repository.ts
├── composables/               # Vue composables
│   ├── useChatState.ts
│   └── useSessionPersistence.ts
├── components/                # Vue components
│   ├── ChatMessage.vue
│   ├── ChatInput.vue
│   ├── PdfAttachment.vue
│   ├── ModelSelector.vue
│   └── SessionActions.vue
├── pages/
│   └── index.vue              # Main chat page
├── server/
│   ├── api/lm/[...].ts        # LM API proxy
│   ├── api/pdf/extract.post.ts # PDF text extraction
│   └── api/session/           # Session persistence API routes
│       ├── create.post.ts
│       ├── rewrite.post.ts
│       ├── delete.delete.ts
│       ├── list.get.ts
│       └── read.get.ts
├── assets/
│   └── css/
│       ├── main.css
│       └── theme.css
└── tests/
    ├── services/
    │   └── session.service.spec.ts
    └── repositories/
        └── session-fs.repository.spec.ts
```

## Session Files

Chats are saved as markdown files in a user cache directory:

- Linux: `~/.cache/FrontNX/chat-sessions/`
- macOS: `~/Library/Caches/FrontNX/chat-sessions/`
- Windows: `%LOCALAPPDATA%\\FrontNX\\chat-sessions\\`

```markdown
---
model: llama-3.2-3b-instruct
service: LM Studio
created: 2026-07-13T17:30:00Z
title: My Chat
temperature: 0.7
max_tokens: 1024
top_p: 0.9
system_prompt: Be concise and friendly.
---

## 2026-07-13T17:30:00Z — User

Hello

## 2026-07-13T17:30:05Z — Assistant (llama-3.2-3b-instruct)

Hi! How can I help you today?
```

The `service` field in session files uses the `llmServerName` config value. The `title` and `params` fields (`temperature`, `max_tokens`, `top_p`, `system_prompt`) are optional and only written when set.

## Features

- Model selection dropdown populated from the server's available models
- Streamed responses with real-time token display
- Per-message deletion and full session clear
- Automatic session persistence to markdown files
- Markdown session files are human-readable and portable
- Thinking/reasoning toggle (supported by the LLM server)
- PDF export via browser print
- **Edit & regenerate** — edit any sent user message to splice the conversation and re-run the assistant reply from that point, or regenerate an existing reply
- **Rename & search** — give sessions custom titles (stored in front-matter) and full-text search across all sessions from the sidebar
- **Export** — download the current conversation as Markdown, JSON, or plain text (in addition to PDF)
- **Model parameters** — per-session temperature, max tokens, top-p, and a system-prompt override, persisted in front-matter
- **Image input** — attach images to messages for vision-capable models (embedded in the session and forwarded as multimodal content)
- **PDF input** — attach PDFs; text is extracted on the FrontNX server, capped, and sent to the model as document context (persisted in the session)

### PDF attachments

Use the PDF button in the composer to attach up to five PDFs per message. The
FrontNX server extracts their text with PDF.js (through `unpdf`), validates the
file header, and returns the text to the composer. Only the extracted text is
sent to the model and saved in the session file — the original PDF is never
stored.

Extracted text is embedded in the message as a fenced `pdf-attachment` block:

````markdown
```pdf-attachment {"name":"report.pdf","pages":3,"characters":18240,"truncated":false}
--- Page 1 ---
...
```
````

The chat renders that block as a collapsible card, while the model receives the
text as ordinary document content. Limits are configurable (see the environment
table above); text beyond `MAX_PDF_TEXT_CHARS` is truncated and clearly marked.
Scanned or image-only PDFs have no text layer and are rejected with a message
instead of being sent empty.

### Markdown & math rendering notes

The renderer supports inline (`$...$`) and display (`$$...$$`) math via KaTeX, plus fenced code blocks (` ```chart `, ` ```svg `, ` ```csv `/` ```tsv `, ` ```json `/`yaml`/`toml`/`xml`, and ` ```sql `/`graphql`) for interactive viewers.

It also **auto-detects bracketed math**: a fenced-by-whitespace block of the form

```text
[
  \frac{a}{b} = c
]
```

that contains LaTeX-like tokens (e.g. `\frac`, `\sqrt`, `\sum`, `=`, `{`) is rendered as a display equation without explicit delimiters. This is a convenience heuristic — legitimate non-math content that happens to contain those tokens (some config or data snippets) may be mis-classified as math. To avoid ambiguity, wrap display math explicitly in `$$ ... $$` (or `\[ ... \]`) instead of relying on bare `[ ... ]` blocks. (See code-review #15.)
