import { useRouter } from "next/router";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { AGENT_VIEW_KEY, agentViewOf } from "../lib/agentViewSwitches";

/** Switches All agents between the cards, the list beside the call flow and the table. */
export function AgentViewToggle() {
  const router = useRouter();
  return (
    <Tabs
      value={agentViewOf(router.query)}
      onValueChange={(next) => {
        const kept = Object.entries(router.query).filter(
          ([key]) => key !== AGENT_VIEW_KEY,
        );
        router.replace(
          {
            pathname: router.pathname,
            query: Object.fromEntries(
              next === "cards" ? kept : [...kept, [AGENT_VIEW_KEY, next]],
            ),
          },
          undefined,
          { shallow: true },
        );
      }}
    >
      <Tabs.List variant="inset" size="md" aria-label="Agent layout">
        <Tabs.Trigger value="cards" label="Cards" />
        <Tabs.Trigger value="list" label="Sankey" />
        <Tabs.Trigger value="table" label="Table" />
      </Tabs.List>
    </Tabs>
  );
}
