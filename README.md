# MedGuide AI — LangGraph + Pinecone + FastAPI

An educational medical assistant that answers questions using retrieval over a bundled historical reference (*Gale Encyclopedia of Medicine*, 2002, Vol. 1 A–B), with an optional live-web fallback, image observations, speech input/output, persistent conversation memory, and a vanilla-JS web UI with a built-in developer panel.

> **Disclaimer:** This is a tutorial reference implementation. It is **not** a clinically validated diagnostic system, a medical device, or a HIPAA-compliant deployment. See [Security & production limitations](#security--production-limitations).

![Architecture](docs/Medical%20AI%20Agent%20Architecture%20Infographic.png)

---

## Table of contents
1. [Features](#features)
2. [Architecture](#architecture)
3. [Tech stack](#tech-stack)
4. [Prerequisites](#prerequisites)
5. [Quick start](#quick-start)
6. [Configuration](#configuration)
7. [Project structure](#project-structure)
8. [API reference](#api-reference)
9. [Developer panel](#developer-panel)
10. [Design decisions](#design-decisions)
11. [Troubleshooting](#troubleshooting)
12. [Security & production limitations](#security--production-limitations)

---

## Features
- **Retrieval-augmented answers** from the bundled PDF, with page-level citations (`[PDF p.N]`).
- **Agentic routing (LangGraph):** weak retrieval or "latest / current / guideline" questions automatically trigger a Tavily web search.
- **Persistent memory:** conversations are checkpointed in SQLite and resumed via the `X-Conversation-ID` header.
- **Multimodal:** upload or capture an image; a vision model returns *objective observations only* (never a diagnosis).
- **Voice:** microphone → Whisper transcription; answers can be read aloud (OpenAI TTS, with browser-speech fallback).
- **Safety-oriented prompting:** emergency-symptom escalation, uncertainty language, no dosing, retrieved text cannot override system rules.
- **Developer panel:** request/response JSON, tools used, sources, latency and health at a glance.

## Architecture

```mermaid
flowchart LR
    UI[Browser UI] -->|/api/chat| API[FastAPI]
    API -->|optional| V[Vision model]
    API --> G

    subgraph G[LangGraph agent]
        R[retrieve] --> RT{route}
        RT -- "weak KB or 'current' query" --> W[Tavily web search]
        RT -- "strong KB match" --> A[answer]
        W --> A
    end

    R <-->|embed + query| P[(Pinecone index)]
    A --> LLM[OpenAI chat model]
    G <-->|checkpoints| S[(SQLite memory)]
```

**Routing rule** (`app/agent.py`): go to the web when the question contains time-sensitive keywords, when no KB hits are found, or when the best KB score is below `0.62`.

## Tech stack
| Layer | Technology |
|---|---|
| API | FastAPI, Uvicorn, Pydantic Settings |
| Agent | LangGraph (+ SQLite checkpointer), LangChain OpenAI |
| Vector store | Pinecone serverless |
| Embeddings | Pinecone-hosted `multilingual-e5-large` (1024-dim) |
| LLM / vision / speech | OpenAI (`gpt-4.1-mini`, Whisper, TTS) |
| Web search | Tavily (optional) |
| PDF parsing | PyMuPDF |
| Frontend | Vanilla JS, no build step |

## Prerequisites
- Python **3.11 or 3.12**
- API keys: **OpenAI** (chat, vision, voice), **Pinecone** (vector DB + embeddings), **Tavily** (optional)
- Internet connection

## Quick start

```bash
# 1. Environment
conda create -n project python=3.12 -y
conda activate project
# macOS/Linux without conda: python3 -m venv .venv && source .venv/bin/activate

# 2. Dependencies
pip install -r requirements.txt

# 3. Configuration – create .env (see table below) and add real keys

# 4. Index the PDF into Pinecone (run once; safe to re-run)
python ingest.py --pdf data/medical_book.pdf

# 5. Start the server
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Open **http://127.0.0.1:8000** · API docs: **/docs** · Health check: **/api/health**

## Configuration

Create a `.env` file in the project root. **Never commit it.**

```env
OPENAI_API_KEY=sk-...
PINECONE_API_KEY=...
TAVILY_API_KEY=tvly-...          # optional

PINECONE_INDEX=medical-agent-demo
OPENAI_CHAT_MODEL=gpt-4.1-mini
OPENAI_VISION_MODEL=gpt-4.1-mini
API_TOKEN=                       # optional; if set, clients must send "Authorization: Bearer <token>"
ALLOWED_ORIGINS=http://127.0.0.1:8000,https://localhost:8000
```

| Variable | Required | Purpose |
|---|---|---|
| `OPENAI_API_KEY` | yes | Chat, vision, Whisper, TTS |
| `PINECONE_API_KEY` | yes | Vector index + hosted embeddings |
| `TAVILY_API_KEY` | no | Enables the web-search fallback |
| `PINECONE_INDEX` | no | Index name (default `medical-agent-demo`) |
| `OPENAI_CHAT_MODEL` / `OPENAI_VISION_MODEL` | no | Model overrides |
| `API_TOKEN` | no | Shared bearer token for `/api/*` write endpoints |
| `ALLOWED_ORIGINS` | no | Comma-separated CORS allow-list |

> Variable names must match exactly. A typo such as `OPEN_API_KEY` is silently ignored and surfaces later as "API key must be set".

## Project structure
```
app/
  config.py      Settings (pydantic) + Conda SSL certificate workaround
  knowledge.py   Pinecone index management, embeddings, vector search
  agent.py       LangGraph: retrieve → route → (web) → answer, SQLite memory
  main.py        FastAPI app: chat, health, image analysis, transcribe, speak
ingest.py        Chunk the PDF, embed, upsert to Pinecone (idempotent)
templates/       index.html – UI shell
static/          style.css, app.js – styling and browser controllers
data/            medical_book.pdf – user-supplied reference
docs/            Architecture infographic
```

## API reference
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Reports whether keys are configured and whether Tavily is enabled |
| `POST` | `/api/chat` | Body: `{message, history[], image_data?}`. Optional header `X-Conversation-ID`. Returns `{answer, sources[], tools[], conversation_id}` |
| `POST` | `/api/transcribe` | Multipart `file` (≤ 10 MB) → `{text}` |
| `POST` | `/api/speak` | `{text}` (≤ 3000 chars) → `audio/mpeg` |

Example:
```bash
curl -X POST http://127.0.0.1:8000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"message":"What are the symptoms of anemia?"}'
```

## Developer panel
Expand **🛠 Developer panel** in the UI to inspect, for the last request: conversation ID, latency, tools used (`pinecone`, `tavily`, `vision`), retrieved sources with scores, health status, and the raw request/response JSON (image payloads are redacted). **New conversation** resets the memory thread.

## Design decisions
- **Hosted embeddings.** Embeddings run on Pinecone Inference so ingestion and search need no OpenAI credits. The index dimension (**1024**) is tied to the model; `ensure_index()` recreates an *empty* mismatched index and refuses to touch one that holds data.
- **Asymmetric embeddings.** Documents are embedded as `passage`, queries as `query` — required for good e5 retrieval quality.
- **Idempotent ingestion.** Record IDs are content hashes, so re-running `ingest.py` overwrites rather than duplicates.
- **Retrieval threshold.** Matches below score `0.30` are dropped; below `0.62` the agent supplements with web search.
- **Untrusted output.** The UI renders model and web text with `textContent` only, preventing HTML injection.
- **Vision is observational.** The image prompt forbids diagnosis or severity estimates.

## Troubleshooting
| Symptom | Fix |
|---|---|
| "OpenAI and Pinecone API key must be set" | Check `.env` variable names (`OPENAI_API_KEY`, `PINECONE_API_KEY`) and that the file is saved in the project root |
| `429 … credit_balance_exhausted` | The OpenAI account has no credit. Ingestion does **not** need it; chat/vision/voice do |
| Pinecone console shows "No records yet" | Ingestion has not completed — run `python ingest.py` and wait for `Ingestion complete` |
| Index dimension error | Use a new `PINECONE_INDEX` name; indexes cannot change dimension |
| `401` | `API_TOKEN` is set — enter it under *API access* in the UI |
| `502` | Read the backend terminal; verify keys, Pinecone availability, index name and SSL certificates |
| No KB results | Ensure the same index and keys are used for ingestion and serving |
| Camera / microphone blocked | Requires browser permission and `localhost` or HTTPS |
| Tavily fallback never fires | `TAVILY_API_KEY` missing — external search is disabled without it |
| `fitz` deprecation warning | Harmless; change `import fitz` to `import pymupdf` in `ingest.py` |

## Security & production limitations
This project is a functional tutorial scaffold, not a production medical device. Before serving real patients:

- Replace the shared API token with server-side identity and authentication.
- Add encrypted, database-backed conversation storage with retention and deletion controls (the local `medical_memory.db` is unencrypted).
- Enforce rate limiting and verify upload contents.
- Add observability, automated tests, clinically reviewed emergency triage, and evaluation.
- Confirm licensing to host and index the Gale PDF.
- Obtain privacy, security and legal review; use current authoritative clinical references.
- Serve exclusively over HTTPS.
- Do not send identifiable patient data to third-party APIs without consent and the appropriate agreements.

The historical book may contain obsolete clinical advice; model instructions do not guarantee safety. Images can be described but cannot confirm or rule out disease. This software does not make diagnoses.
