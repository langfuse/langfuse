# Export staleness

`langfuse.export.staleness_seconds` (distribution, `now − lastSyncAt` watermark) is emitted for every enabled blob, PostHog, and Mixpanel integration on each scheduler tick by `worker/src/services/exportStalenessMetric.ts`; its JSDoc explains why that makes percentiles time-weighted and stalls visible within one tick.

- Tags: `integration` (`blob_storage`, `posthog`, `mixpanel`), `window` (`20m`, `1h`, `1d`, `1w`, `unknown`; PostHog and Mixpanel are always `1h`), `backfill` (`true` while an integration is still exporting history, which looks stale for days), `unit:seconds`, and `env` from the agent. **No `project_id`.**
- Filter `backfill:false` for steady state.
- The steady-state floor is the lag buffer (blob 20 min, PostHog/Mixpanel 30 min) plus up to one export interval, so normalise by `window` when comparing: a `1w` blob export is healthy at about a week of staleness.

Query both Datadog sites:

```text
p95:langfuse.export.staleness_seconds{backfill:false} by {integration,window,env}
max:langfuse.export.staleness_seconds{backfill:false} by {integration,window}
```
