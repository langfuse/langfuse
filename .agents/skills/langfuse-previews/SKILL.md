---
name: langfuse-previews
description: >
  Use Langfuse's disposable per-PR previews at pr-N.preview.langfuse.com
  (synthetic data only). Use for preview access, failed deployments, test-data
  seeding, kubectl debugging, or waking sleeping previews.
---

# Langfuse PR Previews

Every same-repo PR on `langfuse/langfuse` can get a disposable, full-stack
Langfuse environment at `https://pr-<N>.preview.langfuse.com`. Adding the
`preview` label builds a web + worker image and Argo CD (run from the private
`langfuse/infrastructure` repo) deploys it — there is no per-author deploy
allowlist. Pushing updates it; closing the PR tears it down.

Previews are opt-in: the ApplicationSet caps concurrent environments, so add
the label only when a live deployment helps verify the change (UI or
end-to-end flows), not for docs, CI, refactors, or test-covered backend work.

> **⚠️ Synthetic data only.** The login is shared and the URL is public — never
> put a real credential, API key, or customer data into a preview. Treat every
> preview as throwaway.

## Access model

- **Build and deploy — any write-access member.** A *same-repo* PR builds a
  web + worker image and deploys automatically via Argo CD once it has the
  `preview` label (no per-author allowlist). The gate is **write (push)
  access** — opening or labeling a same-repo PR requires it. **Fork PRs never
  build or deploy** (a public-repo PR can't mint the cloud credential).

## Using a preview

- **Spin up** — add the `preview` label to a same-repo PR
  (`gh pr edit <N> --add-label preview`, or `gh pr create --label preview`).
  It builds (~5 min); a bot comment then posts the preview URL and login, a
  `Live preview:` line is pinned at the top of the PR description (removed
  again on teardown), and a deployment in the shared GitHub `PR Preview`
  environment gives the PR a **View deployment** button. A label added by a
  workflow's `GITHUB_TOKEN` starts no build; use your own or an app token.
- **Log in** — previews sign you in automatically as the shared demo user; just
  open the URL. To use the regular sign-in flow instead (e.g. to test auth
  changes), open `/auth/sign-in?autoSignIn=false` and use the credentials in
  the **bot's PR comment** (the source of truth); signing out via the UI also
  lands on that opted-out form, so you stay signed out until you next open a
  protected page. The demo project's
  shared seed identity is `demo@langfuse.com` / `password`, with API keys
  `pk-lf-1234567890` / `sk-lf-1234567890` — shared and synthetic, so never
  treat a preview as private.
- **Open it from Linear** — on any Linear issue linked to the PR, the preview
  sits behind the issue's **Preview** shortcut. Linear builds that shortcut by
  parsing the PR description and bot comments for markdown links whose label
  ends in "preview", so both preview surfaces label their link that way
  (`pr-<N> app preview`, `pr-<N> storybook preview`) — keep that suffix when
  editing either comment, or the shortcut disappears. A bare URL is not
  matched.
- **Read captured email** — each preview has an in-namespace Mailpit SMTP
  sink (invites, password reset, batch-export, spend alerts, mentions). It
  does not send real mail. The UI is not public; port-forward it:
  `kubectl -n langfuse-pr-<N> port-forward svc/preview-mailpit 8025:8025`
  then open `http://localhost:8025`.
- **Know where you are** — every preview page shows a top strip linking back
  to the PR, with the author and when the preview content last changed.
- **Update** — push to the PR; it rebuilds and rolls to the new image (~5 min,
  **same URL, data preserved**). A brief `ImagePullBackOff` during the rebuild
  is normal and self-heals.
- **Tear down** — close the PR, or remove the `preview` label; namespace, data,
  and DNS record are all deleted. **Merging closes the PR, so it tears down too.**

## Good to know

- **Off-hours sleep.** Previews run **Mon–Fri 08:00–24:00 Europe/Berlin**; nights
  and weekends they scale to zero and *stay there* (schedule-driven — a request
  does **not** wake them). To use one off-hours, wake it (needs cluster access):
  `kubectl annotate ns langfuse-pr-<N> downscaler/force-uptime=true --overwrite`
  — replicas return in ~60s, ready in ~3–5 min; undo later with the trailing-`-`
  form (`downscaler/force-uptime-`) so it sleeps again on schedule.
- **Capacity.** A limited number of previews run at once; if the cluster is full,
  a new one's pods sit `Pending` until an old preview is closed.
- **Disposable data.** Closing a PR destroys its database; reopening gives a
  **fresh** environment, not the old one.
- **Forks can't preview.** External / fork PRs never build or deploy.
- **AI gateway.** Changes under `web/src/features/ai-gateway/`,
  `web/src/pages/api/internal/ai-gateway/`, or `ai-gateway/` auto-apply
  `ai-gateway-preview`. That label is what deploys the gateway into the preview.

## Add or improve data in a preview

Previews start pre-seeded with the demo project and some synthetic traces, seeded once on first deploy with the newest trace at that moment; on a preview older than a day, widen the time filter to see them.

**Wait for the preview build and deployment to be ready before seeding** (confirm `https://pr-<N>.preview.langfuse.com/api/public/health` responds or that the preview pods are Ready; wake the preview first if off-hours). **Never target staging or production clusters or namespaces.**

Choose the seeding path that matches the scenario:

1. **Public-API seeders (preferred when available — no cluster access needed).**
   Use public-API scenarios (`agents-mvp-api`, `evaluator-gallery`,
   `assistant-skills`, and any other `target: "api"` scenario) whenever the
   data shape can be created through the Langfuse public API. Point
   `NEXTAUTH_URL` at the preview URL and run directly:
   ```bash
   NEXTAUTH_URL="https://pr-<N>.preview.langfuse.com" pnpm run seed -- evaluator-gallery --count 200
   ```
2. **Direct DB seeding via `scripts/agents/preview-seed.sh` (Cloud Agents and local).**
   For scenarios that write directly to ClickHouse or Postgres — deep traces,
   huge sessions, bulk rows, v4 events, malformed payloads, Postgres-only
   fixtures — run the helper script from the PR branch checkout:
   ```bash
   # Cursor / Grok Build Cloud Agents (uses cursor-cloud-agent AWS profile / CURSOR_AWS_ASSUME_IAM_ROLE_ARN)
   bash scripts/agents/preview-seed.sh <N> deep-chain --v4

   # Local workstation (override with your preview AWS SSO profile)
   AWS_PROFILE=preview bash scripts/agents/preview-seed.sh <N> deep-chain --v4
   ```
   The script strictly validates `<N>` and enforces `^langfuse-pr-[0-9]+$`,
   configures a temporary kubeconfig for `langfuse-preview` (`eu-west-1`),
   reads `langfuse-secrets` without logging secret values, tunnels Postgres and
   ClickHouse on ephemeral local ports (avoiding conflicts with local Docker
   Compose ports), runs `pnpm --filter=shared run seed:scenario` with
   `NEXTAUTH_URL=https://pr-<N>.preview.langfuse.com` and
   `CLICKHOUSE_USER=default`, and tears down port-forwards on exit.

If you prefer to set up the `kubectl port-forward` tunnels manually from your
local checkout (needs cluster access — see [Getting access](#getting-access) —
and a working local `.env`):

```bash
NS=langfuse-pr-<N>              # e.g. langfuse-pr-42

# 1. tunnel Postgres + ClickHouse to localhost (leave these running)
kubectl -n $NS port-forward svc/$NS-postgresql 5432:5432 &
CH=$(kubectl -n $NS get svc -o name | grep clickhouse | head -1)
kubectl -n $NS port-forward "$CH" 8123:8123 &

# 2. per-preview generated passwords (synthetic, disposable)
PGPW=$(kubectl -n $NS get secret langfuse-secrets -o jsonpath='{.data.postgres-password}' | base64 -d)
CHPW=$(kubectl -n $NS get secret langfuse-secrets -o jsonpath='{.data.clickhouse-password}' | base64 -d)

# 3. seed — overrides only the DB connection (your .env supplies the rest);
#    NEXTAUTH_URL makes the CLI's printed deep links point at the preview UI
cd packages/shared
DATABASE_URL="postgresql://postgres:$PGPW@localhost:5432/postgres_langfuse" \
CLICKHOUSE_URL="http://localhost:8123" CLICKHOUSE_USER=default CLICKHOUSE_PASSWORD="$CHPW" \
NEXTAUTH_URL="https://pr-<N>.preview.langfuse.com" \
pnpm run seed:scenario -- deep-chain --v4
```

- `pnpm run seed:scenario -- list` shows every scenario and flag; add
  `--dry-run` to predict counts and write nothing. Full catalog: the
  `seed-test-data` skill.
- **`CLICKHOUSE_USER=default` is not optional.** Previews run ClickHouse as
  `default`, while local `docker-compose.dev.yml` uses `clickhouse` — so without
  the override your local `.env` wins and the seed fails with
  `Code: 516 ... AUTHENTICATION_FAILED`. Postgres needs no equivalent override.
- The last stdout line is a JSON summary with `verified` and clickable `links`
  straight into the preview UI.
- Run from a checkout whose **migrations match the PR** — scenario code and the
  preview DB must agree, so seed from the PR's branch (usually already checked
  out), not a stale `main`.
- **Synthetic data only** — same rule as everywhere else in a preview.

## Debug a preview

Needs cluster access (see [Getting access](#getting-access)). Set your PR's
namespace once — the chart names everything `<namespace>-<component>`, so the
rest derives from it:

```bash
NS=langfuse-pr-<N>              # e.g. langfuse-pr-42
```

**What's running / healthy?**
```bash
kubectl -n $NS get pods                       # web, worker, postgresql, clickhouse, redis, minio
kubectl -n $NS get pods,svc,ingress,pvc       # fuller picture
```
Nothing listed? It's probably asleep off-hours — wake it (below).

**App logs — usually the first stop:**
```bash
kubectl -n $NS logs deploy/$NS-web    --tail=200 -f    # web: UI / API server
kubectl -n $NS logs deploy/$NS-worker --tail=200 -f    # worker: ingestion + async jobs
```
Drop `-f` for a one-shot dump; `--since=15m` bounds by time; `-p` / `--previous`
shows a **crashed** container's logs after a restart (use for `CrashLoopBackOff`).

**Datastore logs** (single-node; get exact pod names from `get pods`):
```bash
kubectl -n $NS logs sts/$NS-postgresql --tail=100
CH=$(kubectl -n $NS get pods -o name | grep clickhouse | head -1)
kubectl -n $NS logs "$CH" --tail=100          # single-node ClickHouse — watch for OOM / restarts
```

**A pod won't start (Pending / CrashLoopBackOff / ImagePullBackOff):**
```bash
kubectl -n $NS describe pod <pod>             # the Events list at the bottom is the reason
kubectl -n $NS get events --sort-by=.lastTimestamp | tail -30
```

**Shell in / restart / reach it without the ALB:**
```bash
kubectl -n $NS exec -it deploy/$NS-web -- sh          # inspect env, curl internal services
kubectl -n $NS rollout restart deploy/$NS-web         # re-roll after a fix
kubectl -n $NS port-forward deploy/$NS-web 3000:3000  # hit localhost:3000, bypassing the ALB
```

**Wake a sleeping preview** (off-hours):
```bash
kubectl annotate ns $NS downscaler/force-uptime=true --overwrite   # replicas back in ~60s, ready ~3–5 min
kubectl annotate ns $NS downscaler/force-uptime-                   # undo later so it sleeps on schedule
```

### Symptom → fix
| Symptom | Likely cause / fix |
|---|---|
| My preview environment is not available | Check for the `preview` label (add it if missing) and inspect the **AWS preview build** workflow. If the PR has merge conflicts, resolve them; GitHub skips the build until then. Other CI checks do not gate the preview build. |
| 🟢 build comment posted, but the URL 404s | Argo CD rollout or ingress still reconciling, or the preview is asleep off-hours — check `kubectl -n langfuse-pr-<N> get pods,ingress`. |
| URL not ready right after building | Build still finishing (~5 min) or a transient `ImagePullBackOff` — it self-heals. |
| Unresponsive at night / on a weekend | Asleep off-hours — wake it (above). |
| Pods `Pending`, never schedule | Cluster at its preview capacity cap — close an old preview. |
| ClickHouse pod restarting / OOM | Single-node ClickHouse is the fragile piece — check its logs first. |

## Getting access

- **Deploy access.** Any same-repo PR with the `preview` label deploys
  automatically via Argo CD — no per-author allowlist change is needed.
- **Cluster access (Cloud Agents).** Cursor / Grok Build Cloud Agents use
  short-lived AWS STS credentials (`CURSOR_AWS_ASSUME_IAM_ROLE_ARN` / the
  `cursor-cloud-agent` AWS profile) scoped to `langfuse-preview` in
  `eu-west-1`. Use `bash scripts/agents/preview-seed.sh <N> <scenario>` for
  direct DB seeding.
- **Cluster access (local engineers)** — available to all Langfuse engineers
  (only needed to debug with `kubectl` or direct-seed locally, not to *use* a
  preview). Set up local access using the
  `~/.aws/config` profile block from the internal Langfuse tracker document
  *"Connect to AWS instances (Aurora, Redis) from local machine"*.
  1. Open `~/.aws/config` and add the `[sso-session langfuse]` + `[profile preview]`
     blocks from that doc (keep any `[sso-session langfuse]` you already have).
  2. `aws sso login --profile preview`
  3. `aws eks update-kubeconfig --name langfuse-preview --region eu-west-1 --profile preview`
     (no `--role-arn` — the role has its own EKS access entry).

---

Preview internals — the EKS cluster, Argo CD ApplicationSet, Helm chart, and the
admin onboarding runbook — live in the private `langfuse/infrastructure` repo
(`k8s/preview/`). Change the preview *system* there, not here.
