# Views

A view is a saved patch. Query nodes call the existing dashboard and events APIs. Transform nodes reshape those signals. Visual nodes are the page. A router node picks the page from the URL.

The patch contract is in [PATCH_FORMAT.md](./PATCH_FORMAT.md).

## Local setup

1. Start the stack (`bash scripts/agents/start-cursor-cloud.sh` in Cursor Cloud, or `pnpm run dev` locally). Apply migrations with `pnpm --filter @langfuse/shared run db:deploy` if the `views` table is missing.
2. Seed the demo project:

```bash
pnpm run seed -- views-agents-demo
```

This writes 14 days of v4 events for six agents and seven user ids (`tenant-a17` through `tenant-g55`). Planner, Researcher, Coder, and Reviewer set `gen_ai.agent.name`. Support and Triage set only `langfuse.agent.name`. The agent template unions both keys. Sign in as `demo@langfuse.com` / `password` on the default project `7a88fb47-b4e2-43b8-a06c-a5ce950dc53a`.

3. Open Views:

```text
http://localhost:3000/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a/views
```

4. Choose **New agent view**. The list page shows one card per agent. Open a card for that agent's runs chart, error count, and latency. **All agents** returns to the list. Append `?mode=edit` to place nodes and wire outlets to inlets. Saving writes the patch; the page path still selects the router page.

## What the agent template measures

Runs are distinct trace ids on the agent span. Latency is that average in seconds, summed across the two metadata keys because each agent sets only one of them. An average over no rows is zero, so the empty key does not wipe the sum. Errors are `ERROR` observations that carry the agent name. Tool rows are `TOOL` observations with that name.

Generations and tools in this seed do not carry either agent key, so the tool table on a detail page is empty and model errors on generations are not counted. Cost is not in this template: a metadata filter matches only the span that stores the name.

## Layout

- `patch/` — schema, node registry, formula and filter grammars, topological evaluator, agent template.
- `components/` — node canvas and the view-mode page.
- `server/viewsRouter.ts` — project-scoped list, get, create, update, delete. Reads use `dashboards:read`. Writes use `dashboards:CUD`.
- `useViewEvaluation.ts` — evaluates the patch and fetches pending query nodes through `dashboard.executeQuery` and `events.metadataValues`.
- Pages live at `web/src/pages/project/[projectId]/views`.
