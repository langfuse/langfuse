import Link from "next/link";
import { useRouter } from "next/router";
import { type AbsoluteTimeRange } from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { SkeletonGroup } from "@/src/components/ui/skeleton-group";
import { compactNumberFormatter } from "@/src/utils/numbers";
import { useAgentRecentCalls } from "../hooks/useAgentRecentCalls";
import { useAgentVizSamples } from "../hooks/useAgentVizSamples";
import { AgentMapCanvas } from "./AgentMapCanvas";
import { AgentViewFrame } from "./AgentViewFrame";
import { AgentViewSwitch } from "./AgentViewSwitch";
import { AgentFanOutPanel } from "./fanout/AgentFanOutPanel";
import { AgentFanOut } from "./viz/AgentFanOut";
import { AgentIslands } from "./viz/AgentIslands";
import { AgentIslands2 } from "./viz/AgentIslands2";
import { AgentSankey } from "./viz/AgentSankey";

/** Where agents without calls go: a panel on the map, loose on the map, names under it, or nowhere. */
type IdleStyle = "panel" | "plain" | "names" | "off";
const IDLE_STYLES: IdleStyle[] = ["plain", "names", "off"];

// Other views of the same agents and calls, switched with `viz` while they are compared.
// `islands2`, `fanout` and `sankey` have no tab: they open by URL only.
const VIEWS = [
  "map",
  "islands",
  "islands2",
  "fanout",
  "fanout2",
  "sankey",
] as const;

/** The listed agents and the calls found between them in recent traces. */
export function AgentMap({
  projectId,
  range,
  agents,
  hrefOf,
  loading,
  listedOnly,
  highlight,
  measure,
}: {
  projectId: string;
  range: AbsoluteTimeRange;
  hrefOf: (agent: string) => string;
  /** Display order. `count` is the formatted trace count, empty when unknown; `traces` the number behind it. */
  agents: Array<{ name: string; count: string; traces: number | null }>;
  /** `agents` is not complete yet. */
  loading: boolean;
  /** Leave out callers and callees that are not in `agents`. */
  listedOnly: boolean;
  highlight: string | null;
  /** What the agents' counts count. */
  measure: "traces" | "runs";
}) {
  const query = useAgentRecentCalls(projectId, range);
  // Other ways to show agents without calls stay behind a switch while they are reviewed.
  const router = useRouter();
  const requested = router.query.loose;
  const idleStyle = IDLE_STYLES.find((style) => style === requested) ?? "panel";
  const view = VIEWS.find((name) => name === router.query.viz) ?? "fanout2";
  // Saved graphs stand in for the page's agents and calls: `data=1`, `data=2`, ...
  const samples = useAgentVizSamples();
  const sample =
    typeof router.query.data === "string"
      ? (samples[Number(router.query.data) - 1] ?? null)
      : null;
  const setView = (next: string) => {
    const query = { ...router.query };
    delete query.viz;
    if (next !== "fanout2") {
      query.viz = next;
    }
    router
      .replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      })
      .catch(() => {});
  };
  if (!sample && (loading || query.isPending)) {
    return (
      <SkeletonGroup>
        <div className="bg-skeleton h-181 rounded-lg" />
      </SkeletonGroup>
    );
  }
  if (!sample && query.isError) {
    return (
      <div role="status" className="flex items-center gap-3 text-sm">
        Recent trace inspection failed.
        <Button
          text="Retry"
          variant="outline"
          size="sm"
          onClick={() => {
            query.refetch();
          }}
        />
      </div>
    );
  }
  const calls = sample ? sample.calls : (query.data?.calls ?? []);
  const shown: typeof agents = sample
    ? sample.agents
        .toSorted((a, b) => b.traces - a.traces)
        .map((agent) => ({
          name: agent.name,
          count: compactNumberFormatter(agent.traces),
          traces: agent.traces,
        }))
    : agents;
  const onlyListed = !sample && listedOnly;
  const listed = new Set(shown.map((agent) => agent.name));
  const unlisted = onlyListed
    ? []
    : [...new Set(calls.flatMap((call) => [call.from, call.to]))]
        .filter((name) => !listed.has(name))
        .map((name) => ({ name, count: "", traces: null }));
  const calling = new Set(
    calls
      .filter(
        (call) => !onlyListed || (listed.has(call.from) && listed.has(call.to)),
      )
      .flatMap((call) => [call.from, call.to]),
  );
  const connected = calling.size > 0;
  const idle = shown.filter((agent) => !calling.has(agent.name));
  const idleOnMap = idleStyle === "panel" || idleStyle === "plain";
  const drawn = idleOnMap
    ? shown
    : shown.filter((agent) => calling.has(agent.name));
  const inspected = (query.data?.inspectedTraceCount ?? 0).toLocaleString();
  const everyone = [...shown, ...unlisted];
  const names = new Set(everyone.map((agent) => agent.name));
  const viz = {
    agents: everyone,
    calls: calls.filter((call) => names.has(call.from) && names.has(call.to)),
    highlight,
    measure: sample ? ("traces" as const) : measure,
    hrefOf,
  };
  const found =
    calls.length === 0
      ? `No calls found in ${inspected} inspected traces.`
      : `Calls seen in ${inspected} recent traces`;
  const status = sample
    ? `${sample.label}: ${sample.window ?? "saved sample"}`
    : found;
  const switches = (
    <AgentViewSwitch label="Visualize as">
      <Tabs value={view} onValueChange={setView}>
        <Tabs.List variant="inset" size="sm" aria-label="Visualize as">
          <Tabs.Trigger value="fanout2" label="Sankey" />
          <Tabs.Trigger value="map" label="Map" />
          <Tabs.Trigger value="islands" label="Islands" />
        </Tabs.List>
      </Tabs>
    </AgentViewSwitch>
  );
  if (view === "fanout2") {
    return (
      <section aria-label="Agent map">
        <AgentFanOutPanel
          projectId={projectId}
          range={range}
          traces={query.data?.traces ?? []}
          sample={sample}
          hrefOf={hrefOf}
          highlight={highlight}
          switches={switches}
        />
      </section>
    );
  }
  return (
    <section aria-label="Agent map">
      <AgentViewFrame status={status} switches={switches}>
        {view !== "map" && (
          <div className="p-5">
            {view === "islands" && <AgentIslands {...viz} />}
            {view === "islands2" && <AgentIslands2 {...viz} />}
            {view === "fanout" && <AgentFanOut {...viz} />}
            {view === "sankey" && <AgentSankey {...viz} />}
          </div>
        )}
        {view === "map" && (idleOnMap || connected) && (
          <AgentMapCanvas
            agents={[...drawn, ...unlisted]}
            calls={calls}
            highlight={highlight}
            panel={idleStyle === "panel"}
          />
        )}
        {view === "map" && idleStyle === "names" && idle.length > 0 && (
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-5 py-3 text-sm">
            {connected && (
              <span className="text-muted-foreground">
                No calls in these traces
              </span>
            )}
            {idle.map((agent) => (
              <span key={agent.name} className="flex items-baseline gap-1.5">
                <Link
                  href={hrefOf(agent.name)}
                  prefetch={false}
                  className="text-dark-blue hover:underline"
                >
                  {agent.name}
                </Link>
                <span className="text-muted-foreground tabular-nums">
                  {agent.count}
                </span>
              </span>
            ))}
          </div>
        )}
      </AgentViewFrame>
    </section>
  );
}
