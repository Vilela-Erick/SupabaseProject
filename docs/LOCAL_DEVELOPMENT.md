# Development and deployment · InWU 2.0

## Requirements

- Node.js 24 and npm (the tests use Node's TypeScript transformation flag).
- Docker Engine or Docker Desktop, with the daemon running.
- [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started). The MVP was validated with CLI 3.7.0, Docker Engine 29.9.3, and Ubuntu WSL 2.
- A Gemini API key for real AI generation. The controlled-provider tests and example board work independently of that key.
- Google Chrome for the browser integration suite.

Use an unlinked checkout for local integration tests. The supplied Windows test runner explicitly rejects a checkout linked to a remote Supabase project.

## Start locally

Clone the repository and install the frontend dependencies.

```bash
git clone https://github.com/Vilela-Erick/SupabaseProject.git
cd SupabaseProject
npm ci
```

Start Supabase from the repository root, in a terminal with Docker access.

```bash
supabase start
supabase migration up --local
```

For a lighter stack, the validated Windows/WSL setup used `supabase start -x studio,logflare,vector,mailpit,imgproxy,supavisor`. The database is available at port 54322 and the local API at port 54321. The migration history should contain the eleven versioned SQL migrations.

On Windows, run the Supabase commands in Ubuntu WSL 2 from the mounted repository directory. For the existing test runner, install the CLI in `~/.local/bin/supabase` inside Ubuntu and make it available on the shell PATH. The runner assumes the Windows checkout is under a drive mounted at `/mnt/<drive>/`. The frontend commands can run in PowerShell using `npm.cmd`.

## Environment variables

Copy the root [`.env.example`](../.env.example) to `.env.local`. Obtain the public local values with:

```bash
supabase status -o env | grep -E '^(API_URL|PUBLISHABLE_KEY|ANON_KEY)='
```

| Frontend variable | Local value |
| --- | --- |
| `VITE_SUPABASE_URL` | `http://127.0.0.1:54321` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Local publishable key or legacy anon key |

Both values are public frontend configuration. With both empty, the frontend opens its browser-local demo. Set both to use persistent Supabase projects.

For live AI planning, copy [`.env.example` for Edge Functions](../supabase/functions/.env.example) to `supabase/functions/.env`.

| Server variable | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Gemini API credential, required for live generation |
| `GEMINI_MODEL` | Optional model override; code default is `gemini-3.5-flash-lite` |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase-provided Edge Runtime configuration |

Actual environment files are ignored by Git. Keep the service-role and Gemini credentials exclusively in the server environment. Restart Vite or the Edge Runtime after changing its configuration.

## Serve and build

In a Supabase terminal, serve all three local Edge Functions. Their handlers validate the user's bearer token, as configured in `supabase/config.toml`.

```bash
supabase functions serve --no-verify-jwt
```

The CLI loads the optional `supabase/functions/.env`; use `--env-file <path>` to explicitly select a private environment file.

In another terminal:

```bash
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open `http://127.0.0.1:5173`. To type-check and build:

```bash
npm run build
npm run preview
```

`npm run build` runs `tsc --noEmit` followed by `vite build`. The compiled application is in `dist/`.

## Validation

### Frontend and analysis contracts

```bash
npm run test:frontend
node --experimental-transform-types --test supabase/tests/analysis.test.ts supabase/tests/planning_handler.test.ts
npm run build
```

These tests run without external services. The analysis and planning handler tests inject controlled responses from Gemini.

### PostgreSQL and concurrency

Run against the local `supabase_db_inwu` container, from a Bash terminal:

```bash
for suite in board project_persistence project_draft_rpcs project_design_storage project_planning; do
  docker exec -i supabase_db_inwu psql -U postgres -d postgres \
    -v ON_ERROR_STOP=1 < "supabase/tests/${suite}.sql" || exit 1
done
sed 's/\r$//' supabase/tests/project_persistence_concurrency.sh | bash
```

The SQL suites roll back their fixtures. The concurrency script uses independent PostgreSQL sessions and removes its test metadata. The script works with Windows-mounted checkouts by normalizing CRLF line endings.

### HTTP and browser integration

With the local stack and Edge Functions running, use the supplied PowerShell wrappers from an unlinked Windows checkout:

```powershell
& .\supabase\tests\run_project_draft_api.ps1
& .\supabase\tests\run_project_design_api.ps1
& .\supabase\tests\run_project_draft_api.ps1 -TestFile project_planning_api.test.mjs
```

The runner reads keys from the local instance in memory, rejects external URLs, and clears temporary environment variables at the end. The suites exercise real Auth, PostgreSQL, and Storage. The planning integration substitutes the external AI response.

For the browser suite, also run Vite at `http://127.0.0.1:5173` with the local public environment configured. The Chrome path defaults to `C:/Program Files/Google/Chrome/Application/chrome.exe`; set `INWU_CHROME` if it differs.

```powershell
& .\supabase\tests\run_project_draft_api.ps1 -TestFile mvp_browser.test.mjs
```

When the local Edge Runtime lacks a Gemini key, setting `INWU_EXPECT_NO_GEMINI_KEY=1` adds a check for the real function's missing-configuration error. The successful planning scenario uses an intercepted request with real local services and a controlled Gemini response. The recorded results are in [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md).

## Stop and reset

```bash
supabase stop
```

Starting again preserves the local volumes. To intentionally reset a disposable local database and reapply its migrations, use `supabase db reset --local`. This discards local database changes and records.

## Production deployment

The published MVP uses Vercel and Supabase Cloud. The following procedure is for a deliberate release, from a separately linked deployment checkout.

1. Back up the database and any stored objects. Confirm the target project and inspect the migration dry run.

   ```bash
   supabase db push --remote --dry-run
   supabase db push --remote
   ```

2. Configure `GEMINI_API_KEY` (and optional `GEMINI_MODEL`) in Supabase Edge Function secrets. Deploy the three functions after the database migrations.

   ```bash
   supabase functions deploy analyze-interface project-designs plan-project --no-verify-jwt
   ```

3. Configure the Vercel project with the production Supabase URL and public key. Use `npm run build` as the build command, `dist` as the output directory, and Node.js 24.
4. Configure Supabase Auth email/password registration, guest sign-ins, site URL, redirect origins, and production email delivery requirements. Coordinate the frontend and function release so users do not create drafts from a mixed-version interface.
5. Smoke-test a designated account in production. Verify sign-in, draft recovery, private image upload and download, a real Gemini generation, task dependencies and progress, and isolation from another account. Record actual production results separately from the local controlled-provider suites.

The live URL is [inwu.vercel.app](https://inwu.vercel.app). The repository records manual validation commands and the release audit. See [Supabase's deployment documentation](https://supabase.com/docs/guides/functions/deploy) and [backup guidance](https://supabase.com/docs/guides/platform/backups).
