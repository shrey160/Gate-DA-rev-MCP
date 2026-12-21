# Gate-DA-rev-MCP

A remote **Model Context Protocol (MCP)** server deployed as a **Supabase Edge Function** (`gate-da-mcp`) backed by Supabase Postgres. It serves the **GATE 2027 Data Science & AI (DA)** revision library (`Gate-DA-Revision`) together with persistent, multi-agent study memory (`study_state` and `study_logs`).

---

## Architecture Overview

```text
shrey160/Gate-DA-Revision (544 Markdown files, read-only source)
        │
        ▼  node scripts/sync-docs.mjs (local CLI or GitHub Actions)
Supabase Postgres
  ├── study_docs    (544 indexed docs: flashcards, checkpoints, PYQs, cheatsheet, INDEX, READMEs)
  ├── study_state   (per-user live snapshot — hard limit: <= 100 lines)
  └── study_logs    (per-user append-only study history)
        │
        ▼  HTTPS / Streamable HTTP MCP
Supabase Edge Function: gate-da-mcp
  ├── OAuth 2.1 (Supabase Auth JWT)       ──► Interactive clients (ChatGPT, Claude, Cursor, etc.)
  └── MCP_API_KEY (Bearer / x-api-key)    ──► Personal / headless / mobile agents
```

---

## Exposed MCP Surface (8 Tools & 7 Resources)

### Tools (8)

| Tool | Purpose |
| :--- | :--- |
| `get_flashcard` | Retrieve a flashcard README by `subject` alias and `card_num` (e.g., `subject='ml'`, `card_num=13`). |
| `get_checkpoint` | Retrieve a single worked checkpoint (`checkpoint_num`) or the full checkpoints deck for a `subject`. |
| `get_pyq` | Retrieve a PYQ/revision-bank question README (`subject`, `question_id`); set `quiz_mode=true` to strip `<details>` answer blocks. |
| `search_topic` | Full-text search across flashcards, checkpoints, PYQs, cheatsheet, and index (`query`, optional `subject`, `doc_type`, `limit`). |
| `get_cross_subject_bridges` | Look up upstream/downstream cross-subject concept bridges from `INDEX.md` for `topic_or_card`. |
| `read_state` | Read the learner's live `study_state` snapshot (`<= 100` lines) and its current line count. |
| `update_state` | Replace the learner's live `study_state` snapshot (strictly enforces the 100-line hard limit). |
| `append_log` | Append a new timestamped summary entry to the strictly append-only `study_logs` table. |

### Resources (7)

| URI Pattern | Description |
| :--- | :--- |
| `gate-da://index` | Master roadmap, flowchart, and cross-subject bridges (`INDEX.md`). |
| `gate-da://maths/cheatsheet` | Engineering Mathematics Master Formula Cheatsheet (`Pyqs/maths/cheatsheet.md`). |
| `gate-da://context/state` | Live learner study state snapshot (`<= 100` lines). |
| `gate-da://context/logs` | Append-only dated session logs (newest first). |
| `gate-da://flashcards/{subject}/{card_id}` | Flashcard README for a given subject and card ID (e.g., `card-05`). |
| `gate-da://flashcards/{subject}/checkpoints` | All embedded worked checkpoints for a given subject. |
| `gate-da://pyqs/{subject}/{question_id}` | Revision-bank / PYQ README for a given subject and question ID. |

---

## Dual-Auth Model (Multi-Agent Connectivity)

`gate-da-mcp` supports **two authentication modes** so both interactive desktop/web clients and headless/mobile agents can share the same study state:

1. **OAuth 2.1 via Supabase Auth (Interactive Clients)**
   - Recommended for clients supporting OAuth 2.1 dynamic discovery (e.g., Claude, ChatGPT, IDE MCP clients).
   - Point the client to the Edge Function URL with no static secret; Supabase Auth issues a scoped JWT identifying your user UUID.
2. **Static API Key (`MCP_API_KEY`) (Headless / Personal / Mobile Agents)**
   - Pass either `Authorization: Bearer <MCP_API_KEY>` or `x-api-key: <MCP_API_KEY>`.
   - Requests authenticated this way are mapped to `MCP_OWNER_USER_ID` (your Supabase Auth user UUID) so every agent reads and writes the same `study_state` and `study_logs`.

> The function is deployed with `--no-verify-jwt` so it can validate **both** Supabase Auth JWTs and `MCP_API_KEY` inside the Edge Function itself.

---

## Step-by-Step Deployment

### 1. Prerequisites
- Node.js 22+ (zero npm dependencies required for `scripts/sync-docs.mjs` and `scripts/test-logic.mjs`)
- Supabase CLI (`npx supabase`)
- A Supabase project with your Auth user created (note its UUID for `MCP_OWNER_USER_ID`)

### 2. Link Project & Push Database Schema
```bash
npx supabase link --project-ref <project-ref>
npx supabase db push
```

### 3. Configure Edge Function Secrets
```bash
npx supabase secrets set \
  MCP_API_KEY=<generate-long-random-secret> \
  MCP_OWNER_USER_ID=<your-supabase-auth-user-uuid>
```
*(Supabase automatically injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` into deployed Edge Functions.)*

### 4. Deploy the Edge Function
```bash
npx supabase functions deploy gate-da-mcp --no-verify-jwt
```

### 5. Sync Study Documents from `Gate-DA-Revision`
Preview the scan first without touching the network:
```bash
node scripts/sync-docs.mjs --source ../Gate-DA-revision --dry-run
```

Then run the live sync (expects 544 markdown documents):
```bash
SUPABASE_URL=https://<project-ref>.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=<service-role-secret-key> \
node scripts/sync-docs.mjs --source ../Gate-DA-revision
```

### 6. Verify Logic Locally
```bash
node scripts/test-logic.mjs --source ../Gate-DA-revision
```

---

## MCP Client Configuration Snippets

### Option A: OAuth 2.1 (URL-only, Interactive Clients)
```json
{
  "mcpServers": {
    "gate-da": {
      "url": "https://<project-ref>.supabase.co/functions/v1/gate-da-mcp"
    }
  }
}
```

### Option B: Bearer API Key (Headless / Mobile / Personal Agents)
```json
{
  "mcpServers": {
    "gate-da": {
      "url": "https://<project-ref>.supabase.co/functions/v1/gate-da-mcp",
      "headers": {
        "Authorization": "Bearer <MCP_API_KEY>"
      }
    }
  }
}
```

---

## Automated Sync (GitHub Actions)

[`.github/workflows/sync-to-supabase.yml`](./.github/workflows/sync-to-supabase.yml) syncs `shrey160/Gate-DA-Revision` (`main`) into Supabase on:
- Manual `workflow_dispatch`
- `repository_dispatch` (`types: [gate-da-revision-updated]`)
- Weekly `schedule` (Sundays at 03:00 UTC)

Add repository secrets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in **Settings → Secrets and variables → Actions**.

---

## Supabase Free-Tier Note

Supabase free-tier projects automatically pause after **7 days of inactivity**. During active GATE 2027 preparation, daily study queries and the weekly scheduled sync workflow keep the project active naturally. If it ever pauses during a break, resume it from the Supabase Dashboard.
