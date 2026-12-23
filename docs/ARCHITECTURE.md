# System architecture · InWU 2.0

InWU is a React single-page application backed by Supabase Auth, PostgreSQL, Supabase Storage, and Deno Edge Functions. The [system diagram](../README.md#system-architecture) presents its principal boundaries. The frontend uses the shared client in `src/supabase.ts` and typed modules in `src/services/`.

## Project lifecycle

```mermaid
stateDiagram-v2
    [*] --> draft: create_project_draft
    draft --> draft: revision checked save / design changes
    draft --> planning: begin_project_planning
    planning --> planning: expired lease recovered
    planning --> draft: fail_project_planning
    planning --> planned: finish_project_planning
    draft --> [*]: coordinated discard
```

`projects` is the canonical identity for a draft and its completed board. The wizard saves information, step, technologies and team membership through transactional RPCs. Design operations use the same parent revision. On a conflict the draft coordinator preserves local changes and requires the user to choose a recovery path. The library loads owner-scoped projects and routes drafts to the wizard, completed plans to the Kanban.

See [database model](DATABASE.md) and [draft RPCs](DRAFT_RPC.md).

## Edge Functions and trust boundaries

| Function | Responsibility |
| --- | --- |
| `analyze-interface` | Original quick analysis path for a single image, using Gemini and `create_interface_plan`. |
| `project-designs` | Reserve, upload, validate, reconcile, delete designs, and coordinate draft discard. |
| `plan-project` | Authorize a saved draft, acquire a planning lease, recover and verify confirmed designs, request Gemini analysis, and finalize the plan. |

Each function verifies the bearer token with Supabase Auth and derives the owner from the session. Privileged writes use narrowly scoped RPCs available to the server role. The browser reads its own rows via RLS and downloads ready designs with its authenticated session. See [security model](SECURITY.md).

### Private file lifecycle

The database reserves generated object paths and positions before upload. The Edge Function checks content type, size, SHA-256 and decoding, then confirms the stored object. PostgreSQL and Storage have separate transaction boundaries, so persistent leases, states and tombstones allow an interrupted operation to be reconciled. A draft with designs can be removed only after coordinated physical cleanup. See [storage protocol](DESIGN_STORAGE.md).

### Planning and task assignment

`begin_project_planning` locks the project, checks the expected revision and confirms that the review step and design states permit generation. It issues a five-minute lease and returns a snapshot. The external Gemini request runs outside the database transaction, with credentials held in the Edge Runtime. For larger aggregate image input, the handler uploads temporary provider files and attempts to remove them when finished.

The shared analysis parser validates task references, skills, descriptions and dependency cycles. `finish_project_planning` verifies the lease token and finalizes the project atomically, creating new worker identities for previously unlinked members, tasks and prerequisites. Existing worker identities are reused. Assignment ranks eligible project members by matching skills, active workload relative to declared availability, and worker UUID. An owner-scoped advisory transaction lock coordinates assignment with task status changes.

If generation fails, `fail_project_planning` can return the project to draft with the matching token. An expired lease can be replaced, and an already finalized project returns its board on retry. The same project UUID persists throughout. Kanban status changes use the existing SQL transition checks and reject movement into active or completed states while prerequisites remain unfinished.

## Design decisions

- [ADR 0001 · Project and team identity](adr/0001-project-draft-model.md)
- [ADR 0002 · Revisions, design reservations and least privilege](adr/0002-draft-integrity-security.md)
- [ADR 0003 · Transactional draft saves and idempotency](adr/0003-draft-rpc-transactions.md)
- [ADR 0004 · Private design storage coordination](adr/0004-private-design-storage.md)
