import { useRouter } from "next/router";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { agentViewOf } from "../lib/agentViewSwitches";

const LOOK_VIEWS = new Map([
  ["side", "list"],
  ["table", "table"],
  ["plus", "tableplus"],
]);

/** Switches All agents between the cards, the list beside the call flow and the two tables. */
export function AgentViewToggle() {
  const router = useRouter();
  const requested =
    typeof router.query.gallery === "string" ? router.query.gallery : "";
  const value = requested
    ? (LOOK_VIEWS.get(requested) ?? "cards")
    : agentViewOf(router.query);
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const kept = Object.entries(router.query).filter(
          ([key]) => key !== "gallery" && key !== "view",
        );
        router.replace(
          {
            pathname: router.pathname,
            query: Object.fromEntries(
              next === "cards" ? kept : [...kept, ["view", next]],
            ),
          },
          undefined,
          { shallow: true },
        );
      }}
    >
      <Tabs.List variant="inset" size="sm" aria-label="Agent layout">
        <Tabs.Trigger value="cards" label="test:card" />
        <Tabs.Trigger value="list" label="test:sankey" />
        <Tabs.Trigger value="table" label="test:table" />
        <Tabs.Trigger value="tableplus" label="test:table+" />
      </Tabs.List>
    </Tabs>
  );
}
