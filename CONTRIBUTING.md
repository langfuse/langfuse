<img width="2400" alt="hero-b (1)" src="https://github.com/user-attachments/assets/5810ae13-15d6-4b60-afd2-927adc501861" />

> ### 🧑‍💻 We're hiring
>
> Langfuse is growing fast (we doubled the team in the last 6 months) - since January 2026 we're part of ClickHouse, we're hiring engineering hybrid across the EU.
> We hire engineers who love open source and great developer experiences.
> **[See open roles →](https://langfuse.com/careers?utm_source=github&utm_medium=readme&utm_campaign=hiring&utm_content=langfuse)**

# Contributing to Langfuse

First off, thanks for taking the time to contribute! ❤️

The best ways to contribute to Langfuse:

- Submit and vote on [Ideas](https://github.com/orgs/langfuse/discussions/categories/ideas)
- Create and comment on [Issues](https://github.com/langfuse/langfuse/issues)
- Open a PR.

We welcome contributions through GitHub pull requests. This document outlines our conventions regarding development workflow, commit message formatting, contact points, and other resources. Our goal is to simplify the process and ensure that your contributions are easily accepted.

We gratefully welcome improvements to documentation ([docs repo](https://github.com/langfuse/langfuse-docs)), the core application (this repo) and the SDKs ([Python](https://github.com/langfuse/langfuse-python), [JS](https://github.com/langfuse/langfuse-js)).

The maintainers are available on [Discord](https://langfuse.com/discord) in case you have any questions.

> And if you like the project, but just don't have time to contribute code, that's fine. There are other easy ways to support the project and show your appreciation, which we would also be very happy about:
>
> - Star the project;
> - Tweet about it;
> - Refer to this project in your project's readme;
> - Submit and vote on [Ideas](https://github.com/orgs/langfuse/discussions/categories/ideas);
> - Create and comment on [Issues](https://github.com/langfuse/langfuse/issues);
> - Mention the project at local meetups and tell your friends/colleagues.

## Making a change

_Before making any significant changes, please [open an issue](https://github.com/langfuse/langfuse/issues)._ Discussing your proposed changes ahead of time will make the contribution process smooth for everyone. Changes that were not discussed in an issue may be rejected.

Once we've discussed your changes and you've got your code ready, make sure that tests are passing and open your pull request.

All changes to the default branch require a PR and approval. A clean Bugbot review of the latest commit can trigger approver-bot approval; sensitive paths such as CI workflows and `CODEOWNERS` require a person. Public fork PRs need a maintainer's approval first, followed by the bot's second approval. See the [approval policy](.agents/skills/git-workflow/references/protected-branches.md) for the full process. Never push directly, force-push, or delete the default branch.

Four checks gate every pull request and are cheaper to run before you open it than to discover in CI:

```bash
pnpm run lint        # eslint; every package runs with --max-warnings 0, so a warning fails
pnpm tc              # typecheck all packages
pnpm exec knip       # unused files, exports and dependencies
pnpm run test        # see "Running Unit Tests" below for the setup this needs
```

`lint` and `typecheck` are cached, so a pass can be a replay of an earlier run. Read turbo's `Cached:` line as well as its `Tasks:` line, and re-run with `pnpm exec turbo run lint --force` if you need to be sure it executed. For a user-visible change, also open the affected screen in a browser and check it — maintainers can add the `preview` label to a same-repo pull request to get a full preview deployment at `pr-<N>.preview.langfuse.com`.

Repository formatting uses [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html). Run `pnpm run format` to format JavaScript, TypeScript, and CSS, or `pnpm run format:check` to check them. The configuration keeps 80-column lines and uses Oxfmt's default Tailwind class sorting in `web`; extra helper-call sorting (`cn`/`clsx`) is not enabled. VS Code and Cursor use the recommended Oxc extension. The web app still uses Prettier standalone in the browser for code evaluator editing.

If a change is too large to review in one pull request, split it into a chained stack of small PRs rather than widening one.

A good first step is to search for open [issues](https://github.com/langfuse/langfuse/issues). Issues are labeled, and some good issues to start with are labeled: [good first issue](https://github.com/langfuse/langfuse/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22).

## Project Overview

We recommend checking out DeepWiki to familiarize yourself with the project:

[![Ask DeepWiki](https://deepwiki.com/badge.svg)](https://deepwiki.com/langfuse/langfuse)

### Technologies we use

- Application (this repository)
  - Next.js 16, Pages Router
  - NextAuth.js / Auth.js
  - tRPC: Frontend APIs
  - Prisma ORM
  - Zod v4
  - Tailwind CSS
  - shadcn/ui tailwind components (using Radix and tanstack)
  - Fern: generate OpenAPI spec and Pydantic models
- JS SDK ([langfuse/langfuse-js](https://github.com/langfuse/langfuse-js))
  - openapi-typescript to generated types based on OpenAPI spec
- Python SDK ([langfuse/langfuse-python](https://github.com/langfuse/langfuse-python))
  - Pydantic for input validation, models generated by fern

### Architecture Overview

See this [diagram](https://langfuse.com/self-hosting#architecture) for an overview of the architecture.

### Network Overview

```mermaid
flowchart TB
    User["UI, API, SDKs"]
    subgraph vpc["VPC"]
        Web["Web Server<br/>(langfuse/langfuse)"]
        Worker["Async Worker<br/>(langfuse/worker)"]
        Postgres["Postgres - OLTP<br/>(Transactional Data)"]
        Cache["Redis/Valkey<br/>(Cache, Queue)"]
        Clickhouse["Clickhouse - OLAP<br/>(Observability Data)"]
        S3["S3 / Blob Storage<br/>(Raw events, multi-modal attachments)"]
    end
    LLM["LLM API/Gateway<br/>(optional)"]

    User --> Web
    Web --> S3
    Web --> Postgres
    Web --> Cache
    Web --> Clickhouse
    Web -.->|"optional for playground"| LLM

    Cache --> Worker
    Worker --> Clickhouse
    Worker --> Postgres
    Worker --> S3
    Worker -.->|"optional for evals"| LLM
```

### Database Overview

The diagram below may not show all relationships if the foreign key is not defined in the database schema. For instance, `trace_id` in the `observation` table is not defined as a foreign key to the `trace` table to allow unordered ingestion of these objects, but it is still a foreign key in the application code.

Full database schema: [packages/shared/prisma/schema.prisma](packages/shared/prisma/schema.prisma)

## Repository Structure

We built a monorepo using [pnpm](https://pnpm.io/motivation) and [turbo](https://turbo.build/repo/docs) to manage the dependencies and build process. The monorepo contains the following packages:

- `web`: is the main application package providing Frontend and Backend APIs for Langfuse.
- `worker`: contains an application for asynchronous processing of tasks.
- `packages`:
  - `shared`: contains shared code between the above packages.
  - `native`: Rust native addon (napi-rs) that the worker loads in-process. See [packages/native/README.md](packages/native/README.md).
  - `config-eslint`: contains eslint configurations which are shared between the above packages.
  - `config-typescript`: contains typescript configurations which are shared between the above packages.
- `ee`: contains all enterprise features. See [EE README](ee/README.md) for more details.

## Development Setup

Requirements

- Node.js 26 as specified in the [.nvmrc](.nvmrc)
- The pnpm version pinned in `package.json` under `devEngines.packageManager`. From the repository root, `source scripts/agents/enable-pnpm.sh` activates it in Bash. With system-managed Node, include `~/.local/bin` on your shell's `PATH`. CI reads the same pin through `pnpm/setup`. The web, shared and worker type checks and selected unit tests use `pnpm dlx` to download and cache Bun 1.5.0 on first use. On x64, Bun requires [SSE4.2](https://bun.com/docs/installation#cpu-requirements).
- [Rust via rustup](https://rust-lang.org/tools/install/) and a native compiler/linker, for the AI gateway (which starts with `pnpm dev`, see [gateway setup](ai-gateway/README.md#run-locally)) and for the worker's native addon (compiled during the worker build, see [packages/native/README.md](packages/native/README.md)). Each crate pins its own toolchain in `rust-toolchain.toml`; rustup installs it on first use.
- Docker to run the database locally
- Clickhouse client

**Note:** You can also simply run Langfuse in a **GitHub Codespace** via the provided devcontainer. To do this, click on the green "Code" button in the top right corner of the repository and select "Open with Codespaces".

### Codex Cloud Setup

You can also attach this repository to an OpenAI Codex cloud environment. The
cloud environment itself is configured in the Codex UI, while the repo-owned
bootstrap is versioned in:

- `scripts/codex/setup.sh`
- `scripts/codex/maintenance.sh`

Recommended Codex UI configuration:

1. Create a new cloud environment for this repository in the Codex UI.
2. Choose a base environment with Node.js 26 support.
3. Set the setup script to:

   ```bash
   bash scripts/codex/setup.sh
   ```

4. Set the maintenance script to:

   ```bash
   bash scripts/codex/maintenance.sh
   ```

5. Keep internet access disabled by default, or only allow the minimum domains
   needed for your task.
6. Add secrets and environment variables in the Codex UI instead of committing
   them to the repository.

Notes:

- This Codex setup is intended for repository tasks such as code changes,
  linting, typechecking, and targeted tests.
- It does **not** start the full Langfuse stack. Local development still uses
  Docker and `pnpm run dx` / `pnpm run dev`.
- Running the full application inside Codex requires external services for
  PostgreSQL, Redis, ClickHouse, and object storage, plus matching environment
  variables in the Codex UI.

### Cursor Cloud Setup

Cursor Cloud Agents use the committed `.cursor/environment.json` and
`.cursor/Dockerfile`. The environment build runs the shared setup script, and
each agent run starts a branch-built six-service Docker Compose stack:

```bash
bash scripts/agents/setup.sh
bash scripts/agents/start-cursor-cloud.sh
```

The start command waits for web, worker, PostgreSQL, ClickHouse, Redis, and
MinIO, then seeds the synthetic demo project and checks both application health
endpoints. Cursor team administrators separately configure the read-only MCP
catalog described in `.agents/README.md`; credentials and OAuth grants belong
in Cursor, never in repository files. Maintainers who need the issue tracker
inside Cloud should also set secret `LINEAR_API_KEY` (personal Linear API key)
in the Cloud Agents dashboard; Linear MCP OAuth does not complete in Cloud.

After local verification, a Cursor agent should open a same-repo reviewable
PR (not a draft) and apply the GitHub `cursor` label. When a live deployment
helps verify the change, it also adds the `preview` label and tests the
`pr-<N>.preview.langfuse.com` deployment.
Follow the [Git workflow branch guidance](.agents/skills/git-workflow/SKILL.md#branch-names), including its tracker-free fallback. Do not require a tracker lookup just to name a branch, and never use a `cursor/` prefix.
When handing work to a human, give a one-sentence TL;DR, a preview URL with
exact test steps (including how to seed or hit the same path on
`http://localhost:3000`), and proof of the fix for user-visible changes
posted on the GitHub PR (screenshot, video, or before/after — not only in
chat). Cursor agents that comment as Cursor may also leave one PR comment
with that proof plus what a reviewer should doubt; Claude Code and other
tools that comment as the human author must not.
Prefer one or two human actions at a time; if you need more, keep each
point simple and super readable. Preview data and any attached artifacts
must remain synthetic. Previews normally run Mon-Fri 08:00-24:00
Europe/Berlin and are not woken with Cursor credentials.

### Shared Agent Setup

This repository keeps the shared agent setup in source control so developers
using different tools can work against the same instructions, bootstrap, and
MCP server catalog.

The catalog includes Next DevTools for routes, compilation errors, and logs from
a running `pnpm run dev:web` server. Run `pnpm run agents:sync`, reload your
agent's MCP configuration, and select this checkout's server with `nextjs_index`.
Use Playwright for browser interaction; see the [diagnostics guide](.agents/README.md#nextjs-runtime-diagnostics).

- Canonical shared docs:
  - `.agents/AGENTS.md`
- Root discovery symlink: `AGENTS.md` -> `.agents/AGENTS.md`
- Folder instructions: `AGENTS.md` in the directory they describe
- Shared agent setup overview: `.agents/README.md`
- Shared skills: `.agents/skills/`
- Shared tool/bootstrap/MCP config: `.agents/config.json`
- Tool-specific MCP configs generated locally from that catalog and not committed:
  - `.mcp.json`
  - `.cursor/mcp.json`
  - `.vscode/mcp.json`
  - `.codex/config.toml`
- Tool-specific runtime shims generated locally from the shared config and not committed:
  - `.claude/settings.json`
  - `.codex/environments/environment.toml`
- Cursor runtime contract generated from shared config and committed because
  Cursor needs it before install:
  - `.cursor/environment.json`
- Tool-specific skill projections generated locally and not committed:
  - `.claude/skills/*`
- Shared bootstrap for agent environments: `bash scripts/agents/setup.sh`

Use a harness that reads `AGENTS.md` directly. For Claude Code, upgrade to
2.1.277 or later and see the compatibility notes in `.agents/README.md`.
Folder instructions need no `CLAUDE.md` copy or symlink.

When you change the shared MCP setup:

1. Edit `.agents/config.json`
2. Run `pnpm run agents:sync`
3. Run `pnpm run agents:check`
4. Commit `.cursor/environment.json` when it changes; do not commit the other
   generated MCP config files or runtime shims

**Steps**

1. Install development dependencies:
   - [golang-migrate](https://github.com/golang-migrate/migrate/tree/master/cmd/migrate#migrate-cli) as CLI
   - [clickhouse binary](https://clickhouse.com/docs/install) on macOS with brew: `curl https://clickhouse.com/ | sh`

2. Fork the repository and clone it locally

   ```bash
   git clone https://github.com/langfuse/langfuse.git
   cd langfuse
   ```

3. Install dependencies and set up pre-commit hooks

   ```bash
   pnpm install
   pnpm run prepare  # Sets up Husky pre-commit hooks for code formatting
   ```

   The pre-commit hook runs formatting checks.

   CI still runs the required checks for pull requests.

4. Create an env file

   ```bash
    cp .env.dev.example .env
   ```

   If any default port (3000, 3030, 5432, 6379, 8123, 9000, 9090, 1025) is already in use on your machine, adjust `.env` before step 5:
   - The host port variables at the top of `.env` only change the Docker port mappings. Update the matching connection settings as well. Otherwise migrations and the app connect to whatever else holds the default port, and `pnpm run dx` resets that database.

     | Host port variable       | Connection settings that must use the same port                                                               |
     | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
     | `POSTGRES_HOST_PORT`     | `DATABASE_URL`, `DIRECT_URL`                                                                                  |
     | `REDIS_HOST_PORT`        | `REDIS_PORT`                                                                                                  |
     | `CLICKHOUSE_HTTP_PORT`   | `CLICKHOUSE_URL`                                                                                              |
     | `CLICKHOUSE_NATIVE_PORT` | `CLICKHOUSE_MIGRATION_URL`                                                                                    |
     | `MINIO_API_PORT`         | `LANGFUSE_S3_BATCH_EXPORT_ENDPOINT`, `LANGFUSE_S3_MEDIA_UPLOAD_ENDPOINT`, `LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT` |
     | `MAILPIT_SMTP_PORT`      | `SMTP_CONNECTION_URL`                                                                                         |

     If you created a `.env.test` (see [Test Database Setup](#test-database-setup)), update the ports in it too.

   - Do not set `PORT` in `.env`. The web app and the worker both load `.env`, so both would try to bind that port. Instead, set `NEXTAUTH_URL` and `LANGFUSE_AI_FEATURES_HOST` to the new web URL and start the two apps separately, in place of `pnpm run dev`:

     ```bash
     PORT=3100 pnpm run dev:web
     PORT=3130 pnpm run dev:worker # only if 3030 is taken; the worker defaults to 3030
     ```

     `pnpm run dx` in step 5 ends by running `pnpm run dev`; stop it once the dev servers start and use these commands instead. Setting `PORT` explicitly also matters because, without it, `next dev` silently moves to 3001 when 3000 is taken, which no longer matches `NEXTAUTH_URL`.

5. Run the entire infrastructure in dev mode. **Note**: if you have an existing database, this command wipes it. Also, this will fail on the very first run. Please run it again.

   ```bash
   pnpm run dx # first run only (resets db, docker containers, etc...)
   pnpm run dev # any subsequent runs
   ```

   You will be asked whether you want to reset Postgres and ClickHouse. Confirm both with 'Y' and press enter.

6. Open the web app in your browser to start using Langfuse:
   - [Sign up page, http://localhost:3000](http://localhost:3000)
   - [Demo project, http://localhost:3000/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a](http://localhost:3000/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a)

7. Log in as a test user:
   - Username: `demo@langfuse.com`
   - Password: `password`

To get comprehensive example data, you can use the `seed` command:

```sh
pnpm run db:seed:examples
```

## Monorepo quickstart

- Available packages and their dependencies

  Packages are included in the monorepo according to the `pnpm-workspace.yaml` file. Each package maintains its own dependencies defined in the `package.json`. Internal dependencies can be added as well by adding them to the package dependencies: `"@langfuse/shared": "workspace:*"`.

- Executing commands

  You can run commands in all packages at once. For example, to install all dependencies in all packages, you can execute:

  ```bash
  pnpm install
  pnpm run dev
  pnpm --filter=web run dev # execute command only in one package
  pnpm tc                   # fast typecheck all packages
  ```

  In the root `package.json`, you can find scripts which are executed with turbo e.g. `turbo run dev`. These scripts are executed with the help of Turbo. Turbo executes the commands in all packages taking care of the correct order of execution. Task definitions can be found in the `turbo.config.js` file.

- Run migrations

  To run migrations, you can execute the following command.

  ```bash
  pnpm run db:migrate -- --name <name of the migration>
  ```

> [!NOTE]
> If you frequently switch branches, use `pnpm run dx` instead of `pnpm run dev`. This command will install dependencies, reset the database (wipe and apply all migrations), and run the database seeder with example data before starting the development server.

> [!NOTE]
> If you find yourself stuck and want to clean the repo, execute `pnpm run nuke`. It will remove all node_modules and build files.

### Toolchain diagnostics and dependency maintenance

- Writable installs automatically deduplicate compatible dependency versions; review
  the lockfile diff as usual. Frozen installs preserve the lockfile.
- Use `pnpm add <package> --save-types` to add available companion types. For older
  runtime majors, explicitly select matching `@types` versions: automatic selection
  uses the catalog or latest eligible typings, not the runtime's major.
- `pnpm change check` checks that the root, web, and worker package versions
  agree. CI runs it too; release-it still owns releases and source version constants.
- Rust build, lint, typecheck, and test scripts share one machine-wide slot across
  worktrees using the same pnpm state directory. `pnpm tasks status` shows holders
  and waiters. Persistent dev servers stay outside this group; direct Cargo commands
  bypass it. This limits concurrent jobs, not compiler threads.
- Turbo watch respects task inputs: Prisma regenerates on schema changes, not
  ordinary shared TypeScript edits. Production caches exclude Next development output.
- Turbo keeps successful task/cache hashes visible with `errors-only` logs. Its
  shared worktree cache has a 7.5 GB cleanup target; eviction runs in the background.
- `pnpm --filter web run analyze` opens Next's Turbopack bundle analyzer;
  `pnpm --filter web run build-trace` opens a Turbopack trace when one is available.

### Bundle analysis

Run `pnpm --filter web run analyze` to inspect the production module graph at
`http://localhost:4000`. Start with the route summary, select the client environment,
and exclude async dependencies when investigating initial-load code. Follow import
chains to identify why a large dependency is included. Graph sizes are not measured
browser transfer sizes; confirm loading behavior in the browser.

Save named snapshots before and after a change to compare them in the analyzer:

```bash
pnpm --filter web run analyze --output --snapshot before
# Make the change, then capture its graph.
pnpm --filter web run analyze --snapshot after
```

For scripts or agent analysis, export a saved graph as JSON Lines without rebuilding:

```bash
pnpm --filter web exec next analyze export --snapshot before > /tmp/langfuse-bundle-before.jsonl
```

Analysis files live under `web/.next/diagnostics/analyze`; keep them out of Git.
The analyzer does not produce a deployable application build.

## System behavior

### Ingestion API `(/public/api/ingestion)`

- the ingestion API takes different event types (creation and updates of traces, generations, spans, events)
- The API loops through each event and:
  - validates the event
  - stores the event raw in the events table
  - calculates tokens for `generations`
  - matches models from the `models` table to model for `generations` events
  - upserts the event in the `traces` or `observations` table
- returns a `207` HTTP status code with a list of errors if any event failed to be ingested

## Commit messages

On the main branch, we adhere to the best practices of [conventional commits](https://www.conventionalcommits.org/en/v1.0.0/). All pull requests and branches are squash-merged to maintain a clean and readable history. This approach ensures the addition of a conventional commit message when merging contributions.

## Running Unit Tests

All tests run in the CI and must pass before merging.
Run the service-independent unit tests with Bun after installing dependencies.

```bash
pnpm run test:unit
pnpm --filter @langfuse/shared run test:unit -t "provider convention registry"
```

The root command generates the Prisma client, builds shared, and runs the
web, worker, shared and sandbox unit tests. No running services are required.

Name service-independent tests `*.unit.test.ts` and keep the `vitest` imports.
In web, put server units in `src/__tests__/server/unit/` and client units next
to their source. Keep server or worker tests that need Vitest, native addons
or running services in `*.servertest.ts` or `*.test.ts` files.

`pnpm --filter web run test-client` runs the full client suite on Bun. It
runs client units first, then discovers `src/**/*.clienttest.{ts,tsx}` and
the remaining tests under `.storybook/docs/`. This second batch loads
`.env.test` and `.env` and uses jsdom by default. Add
`// @vitest-environment node` at the top of a file to run it without a DOM.

Unfiltered `test` in shared, worker and web and worker
`test:exclude-llm-connections` run unit files on Bun and the remaining tests
on Vitest, starting both runners in parallel in CI. Bun uses up to four
isolated workers. Passing a filename or flags to these commands or to
`test-client` selects from the full suite with Vitest. FIPS runs always use Node.

Integration tests **write and delete real data**. Set up a test database first.

### Test Database Setup

Per default, the tests use the local development database. Therefore, wiping your data in the process.
For proper test isolation, create a `.env.test` file in the root directory:

```bash
cp .env.test.example .env.test
```

Then, a different PostgreSQL and Redis are used for the tests.
The `.env.test` file only overrides the set values and falls back on `.env` for all undefined values.

- **PostgreSQL**: Uses separate `langfuse_test` database for isolation
- **ClickHouse**: Uses shared `default` database for now
- **Redis**: Uses database 1 instead of 0 for isolation (Redis data is not cleaned between tests)

Tests automatically create the PostgreSQL test database if it doesn't exist and clean up data between runs.

### Tests in the `web` package (public API)

The `web` package has two main test commands.

- `test` (server tests)
- `test-client`

To run a specific test by name within a file, run:

```sh
cd web  # or use `pnpm --filter web test ...` from the repository root
pnpm test prompts.v2.servertest -t "should handle special characters in prompt names"
```

To run all tests:

```sh
pnpm run test
```

Run interactively in watch mode (not recommended!)

```sh
pnpm run test:watch
```

### Tests in the `worker` package

Run a specific worker test with Vitest.

```sh
pnpm --filter worker run test FILE_YOU_WANT_TO_TEST.ts -t "test name"
```

## CI/CD

We use GitHub Actions for CI/CD, the configuration is in [`.github/workflows/pipeline.yml`](.github/workflows/pipeline.yml)

CI on `main` and `pull_request`

- Check Linting
- E2E test of API using Vitest
- E2E tests of UI using Playwright

CD on `main`

- Publish Docker image to GitHub Packages if CI passes. Done on every push to `main` branch. Only released versions are tagged with `latest`.

### Version tests

Our CI pipeline runs multiple configurations of Langfuse - the "plain" deployment, an "azure" specific deployment, and a "redis-cluster" deployment
using the specific `docker-compose.dev-*.yml` files at the repository root.

Additionally, we use those files to test different ClickHouse versions.
- Azure: Use 25.12 for compatibility testing with our lowest supported version.
- Redis Cluster: Use 26.8 as the latest available ClickHouse release.
- Plain: Use 26.4 as the current Cloud version.

## Staging environment

We run a staging environment at [https://staging.langfuse.com](https://staging.langfuse.com) that is automatically deployed on every push to `main` branch.

The same environment is also used for preview deployments of pull requests. Limitations:

- SSO is not available as dynamic domains are not supported by most SSO providers.
- When making changes to the database, migrations to the staging database need to be applied manually by a maintainer. If you want to interactively test database changes in the staging environment, please reach out.

You can use the staging environment end-to-end with the Langfuse integrations or SDKs (host: `https://staging.langfuse.com`). However, please note that the staging environment is not intended for production use and may be reset at any time.

## Production environment

The default-branch PR and approval policy also covers release version commits. `pnpm run release` runs local preflight checks and dispatches [`cut-release.yml`](.github/workflows/cut-release.yml) instead of pushing directly from a local machine. The promotion workflows below write `production`, whose rules and approved automation identity must be checked separately; their existence does not grant a default-branch bypass.

We run two separate release/deployment processes:

1. **Langfuse Cloud deployment (frequent):**
   - Every commit on the `production` branch triggers an ECS deployment to Langfuse Cloud.
   - To deploy current `main` to Langfuse Cloud, promote `main` to `production` via [`promote-main-to-production.yml`](.github/workflows/promote-main-to-production.yml) (instead of force pushing from a local machine).
2. **Open-source release (less frequent):**
   - Cut a release via `pnpm run release` (or **Actions** -> **Cut Release** -> **Run workflow**). [Cut Release](.github/workflows/cut-release.yml) bumps the version, pushes the `vX.Y.Z` tag, and creates the GitHub release.
   - For releases from `main`, [CI/CD](.github/workflows/pipeline.yml) runs the web, worker and AI gateway FIPS suites on the tagged commit. All must pass before Docker images are built and published. [Cloud promotion](.github/workflows/release.yml) runs independently. The `v3` maintenance line uses Alpine and skips FIPS.
   - [FIPS compatibility](.github/workflows/fips.yml) checks `main` hourly and runs all three suites when the commit changes. A failed run alerts Slack. Use **Run workflow** to retry the same commit or test another branch.

You can trigger the Langfuse Cloud promotion in either way:

1. Preferred local command:

```bash
pnpm run release:cloud
```

This wraps the GitHub CLI trigger and performs preflight checks (main branch/sync checks and migration diff checks against `production`) before dispatching the workflow.

2. GitHub UI: open **Actions** -> **Promote Main to Production** -> **Run workflow**, then set `confirm=promote`.

## Theming

At Langfuse, we utilize CSS variables to manage our theme settings across the platform.

Our approach leverages separate CSS variables for backgrounds (--background) and foregrounds (--foreground), fully adhering to the [shadcn/ui](https://ui.shadcn.com/docs/theming) color conventions. The background suffix can be omitted if the variable is used for the background color of the component. We recommend using HSL values for these colors to enhance consistency and customization. There is no need to manually handle dark mode styling with "dark:" prefixes, as next-themes automatically manages the theme switching.

Given the following CSS variables:

```
--primary: 222.2 47.4% 11.2%; // e.g. background-color
--primary-foreground: 210 40% 98%; // e.g. text-color
```

The background color of the following component will be `hsl(var(--primary))` and the foreground color will be `hsl(var(--primary-foreground))`.

```
<div class="bg-primary text-primary-foreground">Hello</div>
```

### Color Variables

| Variable                         | Description                                                        | Examples                         |
| -------------------------------- | ------------------------------------------------------------------ | -------------------------------- |
| --background                     | Background color                                                   | Default background color of body |
| --foreground                     | Foreground color                                                   | Default text color of body       |
| --muted                          | Muted background color                                             | TabsList, Skeleton and Switch    |
| --muted-foreground               | Muted foreground color                                             |                                  |
| --popover                        | Popover background color                                           | DropdownMenu, HoverCard, Popover |
| --popover-foreground             | Popover foreground color                                           |                                  |
| --card                           | Card background color                                              | Card                             |
| --card-foreground                | Card foreground color                                              |                                  |
| --border                         | Border color                                                       | Default border color             |
| --input                          | Input field border color                                           | Input, Select, Textarea          |
| --primary                        | Primary button background colors                                   | Button variant="primary"         |
| --primary-foreground             | Primary button foreground color                                    |                                  |
| --secondary                      | Secondary button background color                                  | Button variant="secondary"       |
| --secondary-foreground           | Secondary button foreground color                                  |                                  |
| --accent                         | Used for accents such as hover effects                             | DropdownMenuItem, SelectItem     |
| --accent-foreground              | Used for texts on hover effects                                    | DropdownMenuItem, SelectItem     |
| --destructive                    | Destructive action color for background                            | Button variant="destructive"     |
| --destructive-foreground         | Destructive action color for text                                  |                                  |
| --ring                           | Focus ring color                                                   | MultiSelect                      |
| --primary-accent                 | Primary accent color used for branding                             | Layout                           |
| --muted-green                    | Muted green for Event label                                        | ObservationTree                  |
| --muted-magenta                  | Muted magenta for Generation label                                 | ObservationTree                  |
| --muted-blue                     | Muted blue for Span label                                          | ObservationTree                  |
| --muted-gray                     | Muted gray for disabled status badges                              | StatusBadge                      |
| --accent-light-green             | Light green accent for background of output and assistant messages | IOPreview, Generations, Traces   |
| --accent-dark-green              | Dark green accent for border of output and assistant messages      | CodeJsonViewer and IOPReview     |
| --light-red                      | Light red for error background                                     | level-color and StatusBadge      |
| --dark-red                       | Dark red for error text and error badge dot color                  | level-color and ErrorPage        |
| --light-yellow                   | Light yellow for warning background                                | LevelColor                       |
| --dark-yellow                    | Dark yellow for warning text                                       | LevelColor                       |
| --light-green                    | Light green for success status badge background                    | StatusBadge                      |
| --dark-green                     | Dark green for success text, badge text and dots (emerald-800)     | StatusBadge, Badge, Switch       |
| --light-blue                     | Light blue for background of Staging label                         | StatusBadge                      |
| --dark-blue                      | Dark blue for info text, links and badge text (blue-800)           | StatusBadge, Badge, Banner       |
| --accent-light-blue              | Light blue accent for table link hover effect                      | TableLink                        |
| --accent-dark-blue               | Dark blue accent for table link text                               | TableLink                        |
| --find-match-selected-background | Background color for selected search matches                       | CodeMirrorEditor                 |
| --find-match-selected-foreground | Foreground color for selected search matches                       | CodeMirrorEditor                 |
| --find-match-background          | Background color for search matches                                | CodeMirrorEditor                 |
| --surface-sunken                 | Off-white panel behind detail content (99%, lighter than zinc-50)  | Trace detail panel, nav sidebar  |
| --surface-section                | Grey box behind every I/O section body in the trace preview        | IOSection, IOPreview, CodeView   |
| --line-dotted                    | Dotted connector lines; dimmed in dark                             | dotted-line-y, prompt timeline   |
| --surface                        | Sticky table chrome fill; follows --surface-context                | Table headers, footers           |
| --observation-<type>-line        | Observation type colour for stroked icons and borders              | LangfuseEntityTypeIcon, graph nodes |
| --observation-<type>-fill        | Observation type colour for fills under white icons                | ItemTypeTile, timeline bars      |
| --primary-accent-fill            | Accent fill under white icons; darker than --primary-accent in dark | ItemTypeTile                     |

### Adding New Colors

1. Global Definitions: Add new CSS variable definitions in the global.css file.
2. Tailwind Configuration: Reflect these new colors in the tailwind.config.js to maintain alignment with Tailwind's utility classes.

By following these guidelines, you can ensure that any contributions to our theme are consistent, maintainable, and aligned with our design system.

## Maintainers

### Using secrets stored in 1Password

When applying changes to non-local environments, you may need to use secrets stored in 1Password. We use the 1Password CLI for this purpose.

Example:

```bash
op run --env-file="./.env" -- pnpm --filter=shared run db:deploy
```

### Editing default models and prices

You can update the default AI models and prices by adding or updating an entry in `worker/src/constants/default-model-prices.json`.

Please note that

- prices are in USD
- the list is ordered by ID, so make sure to keep this order and insert new models at the end of the list
- the `updated_at` field must be updated with the current date in ISO 8601 format. Otherwise, the change will be ignored.

### Transition period until V3 release

Until the V3 release, both the JSON record must be updated **and** a migration must be created to continue supporting self-hosted users. Note that the migration must updated both the `models` as well as the `prices` table accordingly.

## Updating the OpenAPI Specs & fern SDKs

We maintain the API specifications manually to guarantee a high degree of understandability. If you made changes to the API, please update the respective `.yml` files in `fern/apis/...`.

To export the respective `openapi.yml` files which power the online API reference, run:

```sh
pnpm run openapi:export
```

Commit the updated files under `web/public/generated/`. CI re-runs this export on PRs that touch `fern/**` or the served specs and fails if they drift (`pnpm run openapi:check`).

This command also syncs standard OpenAPI `deprecated` flags and `**Deprecated:** …` description notices from the endpoint `availability` metadata in the Fern definitions.

To generate the server SDKs, run:

```sh
pnpm dlx fern-api@3.88.0 generate --api server
```

**Note:** You need a signed in fern account to generate SDKs.

## License

Langfuse is MIT licensed, except for the `ee` folders. See [LICENSE](LICENSE) and [docs](https://langfuse.com/docs/open-source) for more details.

When contributing to the Langfuse codebase, you need to agree to the [Contributor License Agreement](https://cla-assistant.io/langfuse/langfuse). You only need to do this once and the CLA bot will remind you if you haven't signed it yet.

### Troubleshoot CLA License Check

If the CLA check still isn't passing after signing, it may be due to this [known cla-assistant bug](https://github.com/cla-assistant/cla-assistant/issues/520). Comment `/check-cla` on your PR to retrigger the license check.

If it still isn't passing, the author header in your commits is likely missing your GitHub email address ([example patch](https://github.com/langfuse/langfuse/commit/f301bb528f5ca6944bd04afae3c1a87390f9b92e.patch)). To fix this, set your email address in your git config and rebase.

Run this only on your unprotected PR branch, substituting its name and the remote that hosts it below. For a fork PR, use your fork remote as `YOUR_PR_REMOTE`. Never rewrite or force-push the default branch or another protected branch.

```bash
git switch YOUR_PR_BRANCH
git config user.email "YOUR_GITHUB_EMAIL"
git rebase --exec "git commit --amend --no-edit --reset-author" origin/main
git push --force-with-lease YOUR_PR_REMOTE HEAD:refs/heads/YOUR_PR_BRANCH
```
