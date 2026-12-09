# Agents

Employee/Internal View, effective v4 and `traces:read` gates are shared by navigation, the page and structural evidence endpoints. Internal eligibility never grants project membership.

- `AgentsPage` owns the native date selection and a per-period three-slot query scheduler. Entity/account/period changes remount request owners; previous-agent figures are never placeholders for the next agent.
- `useAgentDiscovery` requests the three exact stored name facets in parallel. `discovery` merges exact values and takes the largest sampled estimate. `nameSnapshot` persists only 50 names in each of six user/project/range scopes for 15 minutes. Every visit revalidates. Only three fresh successes retire old names; sign-out/access loss invalidate pending snapshot writers.
- `AgentGalleryCard` uses viewport activation and one scoped additive series for both its sparkline and settled observation count. Confirmation resolves capped metadata values against full storage before creating exact-name links.
- `AgentDetail` mounts one native table or dashboard tab. Dates, immutable `agentScope`, URL filters and search are shared. Unsupported chart filters disable charts explicitly. Scoped batch/export/save actions stay unavailable until their contracts can preserve the immutable scope.
- `agentQueries` owns fixed native widget recipes. Model cost uses directly matched generations with explicit recorded-price evidence. Unknown pricing stays unavailable; recorded zero stays zero. Run analytics use the canonical server execution predicate before pagination and aggregation.
- `AgentRecentCalls` is opt-in. The server bounds candidate traces, spans, bytes and elapsed time. Only complete, unambiguous parent chains establish edges; examples open the native peek focused on the child execution.
- Native tracing uses `AgentTraceEvidenceProvider` and `AgentRunMarker` for one additional run cue and one observation-header link, preserving type colors and selection behavior.
- Native Tracing and Observations project the URL's exact agent scope into the shared search bar as `agentName:` (`agent:` is an alias). `agentSearch` validates the single-name contract and removes its virtual field before ordinary filters reach the backend. `AgentSearchBarRow` shares the dropdown's authorized, cached discovery and full-name confirmation. AI filtering stays unavailable on this pilot surface until it can preserve that scope.

The pilot adds no new product analytics events. Native table/peek interactions retain their metadata-only instrumentation. Agent names and scopes are blocked from replay DOM and redacted at telemetry URL/property boundaries.

Synthetic verification: `pnpm run seed -- agents-mvp` (v4 by default), or add `--days 1 --extra-agents 60` for viewport scheduling. Seed output includes links to the gallery, nested call and repeated executions within one trace.
