# Output template

Findings first, recommendations last. If the data does not support a hypothesis, say so; never invent root causes to fill the template. For a requested tracker action, use `linear-agent-writes`.

## Section order

1. **Header:** data source, time window, sweep scope.
2. **Volume and error-rate split:** a table by region, always. If only one region is affected, a single row is fine, but note the other was checked and clean.
3. **Hotspots:** a table by `(projectId, dominant cause)` or by cluster.
4. **Root cause by error class:** one subsection per cluster.
5. **Suggested patches:** P0, P1, P2, each with file paths and a short code sketch.
6. **Dashboards:** Datadog UI URLs for the queries you ran.

## Skeleton

````markdown
## Datadog APM + log analysis (<N>-day window, <YYYY-MM-DD> → <YYYY-MM-DD>)

Source: APM spans with `resource_name:"<span name>"` across EU and US.

### Volume & error rate — <one-line summary of regional split>

| Region | Total spans | Errors | Error rate |
|---|---|---|---|
| EU (`prod-eu`) | <n> | <n> | **<pct>%** |
| US (`prod-us`) | <n> | <n> | **<pct>%** |

<One sentence explaining where the noise actually lives.>

### Hotspots — concentrated on ~<N> <region> projects

| ProjectId | Errors | Dominant cause |
|---|---|---|
| `<projectId>` | <n> | `<error message>` (<n>) + others |

## Root cause by error class

### 1. `<error message>` — <n> errors, <n> projects
<2–4 sentences on what this error is at the implementation level (library, call site), then candidate causes by likelihood, marked confirmed or speculative.>

### <N>. <Symptom of upstream failure>
<Use when a class is a symptom of another class, so patches don't double-count.>

## Suggested patches

### P0 — <one-line summary>
<Why P0: what noise it kills, what data it stops corrupting, what it unblocks.>

```ts
// <relative path from repo root>
// 5–20 line sketch; it need not compile, it must show the shape of the change.
```

### P1 — <smaller fix>

### P2 — <separate finding surfaced incidentally>

### Regional split explanation (only if relevant)
<Usually not an infra bug, just where the affected tenants live.>

Dashboards:
- EU APM: <url>
- US APM: <url>
````

## Rules

- Lead with numbers ("23.5% error rate"), not adjectives.
- Mark symptoms as symptoms; they get no P0 of their own.
- Every patch names a file (`worker/src/features/<…>/<file>.ts`); mark sketches that hand-wave types.
- Out-of-scope findings (a Prisma pool issue while debugging PostHog) go in P2 with a sentence saying they are separate.
- If the data does not converge, say so and use as many class subsections as it warrants.
- If the only finding is misconfigured tenant credentials, the patches section can be one sentence, but keep the dashboards.
- If Datadog access fails or data is insufficient, write what you tried, what was missing, and what would let the next investigator continue.
