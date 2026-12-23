# InWU 2.0

[English](README.md) | [Español](README.es.md)

AI-assisted software project planning and task management, built with React, PostgreSQL, and Supabase.

## Project overview

InWU turns interface designs into dependency-aware development plans. Gemini proposes the tasks, while PostgreSQL manages persistence, authorization, assignment, and workflow transitions. Originally built for Supabase Builder Day, it evolved into a deployed portfolio MVP focused on data integrity, concurrency, and recoverability.

## Live demo

**[Open InWU](https://inwu.vercel.app)** · [Source repository](https://github.com/Vilela-Erick/SupabaseProject)

Create an account or enter as a guest. The example board provides a quick way to explore task dependencies without generating a new plan.

## Key features

- Persistent four-step project wizard and a library for resuming drafts and plans.
- Email/password authentication and guest account linking.
- Private storage for up to five PNG, JPEG, or WebP designs, each up to 5 MiB.
- AI-assisted planning, deterministic assignment, and persistent Kanban with dependency-aware transitions.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React 19, TypeScript, Vite, CSS |
| Backend | Supabase Auth, PostgreSQL, PostgREST, Deno Edge Functions |
| Storage | Supabase Storage, SHA-256, ImageMagick WASM validation |
| AI | Google Gemini API |
| Testing | Node.js test runner, SQL integration tests, independent PostgreSQL sessions, HTTP and Chrome browser tests |
| Hosting | Vercel (frontend), Supabase Cloud (backend) |

## System architecture

```mermaid
flowchart LR
    UI["React SPA / typed services"]
    Auth["Supabase Auth"]
    DB["PostgreSQL / RPCs / RLS"]
    Edge["Supabase Edge Functions"]
    Storage["Private Storage"]
    Gemini["Gemini API"]

    UI -->|"Session"| Auth
    UI -->|"JWT + reads / RPCs"| DB
    UI -->|"JWT + file / plan requests"| Edge
    UI -->|"Authenticated downloads"| Storage
    Edge -->|"Verify identity"| Auth
    Edge -->|"Restricted RPCs"| DB
    Edge -->|"File operations"| Storage
    Edge -->|"Validated project context"| Gemini
```

The shared Supabase client and typed services handle browser requests. Edge Functions verify callers and coordinate privileged operations. PostgreSQL holds authoritative project state.

See [Architecture](docs/ARCHITECTURE.md) and [Security](docs/SECURITY.md) for the request flows and trust boundaries.

## Database design

Eleven versioned SQL migrations define seven application tables: `projects`, `project_technologies`, `project_designs`, `project_members`, `workers`, `tasks`, and `task_dependencies`. The project UUID persists from draft to completed plan. Composite foreign keys enforce ownership and same-project dependencies; constraints and unique indexes enforce state, request identity, and design capacity.

[Entity-relationship diagram and schema details](docs/DATABASE.md) · [Architecture decision records](docs/adr/)

## Engineering challenges and solutions

| Challenge | Implementation |
| --- | --- |
| Atomic writes and optimistic concurrency control | Transactional RPCs lock the draft, compare the expected revision, and save related rows atomically. A trigger increments the revision. Conflicts preserve local edits for explicit resolution. |
| Idempotent operations | Scoped unique indexes and stable request UUIDs deduplicate draft creation and matching design reservations. Retrying a completed plan returns its persisted board. |
| Ownership and least privilege | Row-Level Security (RLS), composite foreign keys, and restricted RPC execution protect owner-scoped resources. Privileged credentials remain on the server. |
| Database and Storage coordination | Generated paths, leases, byte validation, and persistent file states support recovery after interrupted uploads and deletions. Draft deletion requires physical cleanup. |
| AI reliability and assignment | A validated task graph and leased, atomic finalization prevent duplicate task insertion. SQL ranks eligible team members by skill overlap, active workload relative to availability, then UUID. |
| Frontend integration | Typed contracts, normalized errors, stable operation IDs, and a shared mutation coordinator synchronize drafts, designs, and revisions. |

Implementation details are documented in [Draft RPCs](docs/DRAFT_RPC.md) and [Private design storage](docs/DESIGN_STORAGE.md).

## Testing and validation

| Local validation | Result |
| --- | --- |
| Frontend and persistence service tests | 63/63 passed |
| Analysis and planning handler tests | 21/21 passed |
| SQL test suites | 5/5 passed |
| PostgreSQL concurrency scenarios | 2/2 passed |
| HTTP integration suites | 3/3 passed |
| TypeScript and production build | Passed |
| End-to-end Chrome workflow | Passed |

Frontend, analysis tests, and build were rerun on December 23, 2026. SQL, HTTP, and Chrome results come from the recorded local MVP regression, using real local Auth, PostgreSQL, and Storage with controlled Gemini responses. The public frontend returned HTTP 200 on December 23; functional test results above refer to the local environment. Tests run manually through repository commands.

[Reproduce the test suites](docs/LOCAL_DEVELOPMENT.md#validation) · [Validation history](docs/DEVELOPMENT_STATUS.md)

## Local development setup

Requirements are Node.js 24, npm, Docker, and the Supabase CLI (tested with 3.7.0).

```bash
git clone https://github.com/Vilela-Erick/SupabaseProject.git
cd SupabaseProject
npm ci
supabase start
supabase migration up --local
```

Copy [`.env.example`](.env.example) to `.env.local` and configure the public values from the local Supabase instance:

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<local publishable or anon key>
```

For live AI planning, copy [the Edge environment example](supabase/functions/.env.example) to `supabase/functions/.env` and provide your Gemini API key there. Supabase supplies its runtime environment variables.

Start the Edge Functions and frontend in separate terminals:

```bash
supabase functions serve --no-verify-jwt
npm run dev -- --host 127.0.0.1 --port 5173
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). Leaving both frontend environment variables empty enables the local demo mode.

See [Local development](docs/LOCAL_DEVELOPMENT.md) for Windows/WSL setup, environment configuration, and all validation commands.

## Production deployment

The release reports 11 database migrations applied and three Edge Functions deployed (`analyze-interface`, `project-designs`, and `plan-project`) on Supabase Cloud.

- Apply migrations in version order after backup and dry run.
- Deploy Edge Functions with server-side Gemini credentials and configure Supabase Auth.
- Build the Vercel frontend with `npm run build`, publishing `dist/` with the two public `VITE_SUPABASE_*` variables.

The [deployment procedure](docs/LOCAL_DEVELOPMENT.md#production-deployment) records the commands and smoke-test checklist.

## Known limitations

- This is a portfolio MVP. AI output quality and availability depend on Gemini, and the automated suites use controlled provider responses.
- File recovery and interrupted draft deletion require explicit reconciliation; scheduled background cleanup remains future work.
- Draft saving is explicit. Conflict resolution lets users choose the server version or retain their own edits, with subsequent revision-checked saving.
- Project membership and task assignment are scoped to a single owner. Team members represent workers in that owner's project.
