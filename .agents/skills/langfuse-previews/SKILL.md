---
name: langfuse-previews
description: >
  Use when spinning up, accessing, seeding, waking, or debugging a Langfuse PR
  preview at pr-N.preview.langfuse.com (synthetic data only).
---

# Langfuse PR previews

A same-repo PR on `langfuse/langfuse` with the `preview` label gets a disposable full-stack environment at `https://pr-<N>.preview.langfuse.com`. Argo CD in the private `langfuse/infrastructure` repo (`k8s/preview/`) deploys it; change the preview system there, not here.

> **Synthetic data only.** The login is shared and the URL is public: never put a real credential, API key, or customer data into a preview.

## Access model (two independent gates)

- **Build:** any write-access member, by labeling a same-repo PR. Fork PRs never build or deploy. A label added by a workflow's `GITHUB_TOKEN` starts no build; use your own or an app token.
- **Deploy:** the PR **author** must be on the allowlist (the `author` selector in the Argo CD ApplicationSet). Otherwise the image builds but the URL 404s; see [Getting access](#getting-access).

## Using a preview

- **Spin up:** `gh pr edit <N> --add-label preview` (or `gh pr create --label preview`). It builds in about 5 minutes and a bot comment posts the URL and login.
- **Log in:** previews sign you in automatically as the shared demo user. To test the real sign-in flow, open `/auth/sign-in?autoSignIn=false` and use the credentials in the bot's PR comment (the source of truth); signing out also lands there.
- **Captured email:** each preview has a Mailpit SMTP sink (invites, password reset, batch exports, spend alerts, mentions) and sends no real mail. `kubectl -n langfuse-pr-<N> port-forward svc/preview-mailpit 8025:8025`, then open `http://localhost:8025`.
- **Update:** push to the PR; it rebuilds in about 5 minutes with the same URL and data. A brief `ImagePullBackOff` during the rollout self-heals.
- **Tear down:** closing (including merging) the PR or removing the label deletes the namespace, data, and DNS record. Reopening gives a fresh environment.
- **Sleep:** previews run Mon–Fri 08:00–24:00 Europe/Berlin and scale to zero otherwise; a request does not wake them (see [Debug a preview](#debug-a-preview)).
- **AI gateway:** the `ai-gateway-preview` label is what deploys the gateway into a preview. `preview-autolabel.yml` adds it for gateway paths; add it yourself otherwise.

## Add or improve data in a preview

Previews start with the demo project and synthetic traces seeded once on first deploy; on a preview older than a day, widen the time filter. For a specific shape (deep trace, huge session, bulk traces, v4 events, malformed payloads), run the seed CLI from your local checkout against the preview's datastores; the `seed-test-data` skill maps the need to a scenario.

Needs cluster access and a working local `.env`. Seed from the PR's branch so scenario code matches the preview's migrations.

```bash
NS=langfuse-pr-<N>

# tunnel Postgres + ClickHouse (leave running)
kubectl -n $NS port-forward svc/$NS-postgresql 5432:5432 &
CH=$(kubectl -n $NS get svc -o name | grep clickhouse | head -1)
kubectl -n $NS port-forward "$CH" 8123:8123 &

PGPW=$(kubectl -n $NS get secret langfuse-secrets -o jsonpath='{.data.postgres-password}' | base64 -d)
CHPW=$(kubectl -n $NS get secret langfuse-secrets -o jsonpath='{.data.clickhouse-password}' | base64 -d)

# NEXTAUTH_URL makes the printed deep links point at the preview
cd packages/shared
DATABASE_URL="postgresql://postgres:$PGPW@localhost:5432/postgres_langfuse" \
CLICKHOUSE_URL="http://localhost:8123" CLICKHOUSE_USER=default CLICKHOUSE_PASSWORD="$CHPW" \
NEXTAUTH_URL="https://pr-<N>.preview.langfuse.com" \
pnpm run seed:scenario -- deep-chain --v4
```

`CLICKHOUSE_USER=default` is required: previews run ClickHouse as `default` while local `docker-compose.dev.yml` uses `clickhouse`, so without it your `.env` wins and the seed fails with `Code: 516 ... AUTHENTICATION_FAILED`.

## Debug a preview

Needs cluster access (see [Getting access](#getting-access)). The chart names resources `<namespace>-<component>`:

```bash
NS=langfuse-pr-<N>
kubectl -n $NS get pods                                   # web, worker, postgresql, clickhouse, redis, minio
kubectl -n $NS logs deploy/$NS-web --tail=200             # also deploy/$NS-worker; -p for a crashed container
kubectl -n $NS logs sts/$NS-postgresql --tail=100
kubectl -n $NS logs "$(kubectl -n $NS get pods -o name | grep clickhouse | head -1)" --tail=100
kubectl -n $NS describe pod <pod>                         # Events explain Pending / CrashLoopBackOff
kubectl -n $NS port-forward deploy/$NS-web 3000:3000      # bypass the ALB

# wake a sleeping preview: replicas return in ~60s, ready in ~3–5 min
kubectl annotate ns $NS downscaler/force-uptime=true --overwrite
kubectl annotate ns $NS downscaler/force-uptime-          # undo later so it sleeps on schedule
```

| Symptom | Likely cause / fix |
|---|---|
| No preview environment | Check the `preview` label and the **AWS preview build** workflow. GitHub skips the build while the PR has merge conflicts; other CI checks do not gate it. |
| Build comment posted, but the URL 404s | PR author is not on the deploy allowlist. |
| URL not ready right after building | Rollout still finishing or a transient `ImagePullBackOff`. |
| No pods, or unresponsive at night or on a weekend | Asleep; wake it. |
| Pods `Pending`, never schedule | Cluster at its preview capacity cap; close an old preview. |
| ClickHouse pod restarting or OOM | Single-node ClickHouse is the fragile piece; check its logs first. |

## Getting access

- **Deploy access (self-serve):** add your GitHub login to the `author` selector in `k8s/preview/bootstrap/applicationset.yaml` in `langfuse/infrastructure`, open a PR, and merge it. Argo re-syncs; no admin needed.
- **Cluster access (all Langfuse engineers; only for `kubectl`):** add the `[sso-session langfuse]` and `[profile preview]` blocks from the internal tracker doc *"Connect to AWS instances (Aurora, Redis) from local machine"* to `~/.aws/config` (keep an existing `[sso-session langfuse]`), then:
  1. `aws sso login --profile preview`
  2. `aws eks update-kubeconfig --name langfuse-preview --region eu-west-1 --profile preview` (no `--role-arn`; the role has its own EKS access entry).
