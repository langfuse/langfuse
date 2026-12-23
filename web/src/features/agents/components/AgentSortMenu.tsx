import { useRouter } from "next/router";
import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { type AgentSort, agentSortOf } from "../lib/agentViewSwitches";

const SORT_OPTIONS: { label: string; value: AgentSort }[] = [
  { label: "Name", value: "name" },
  { label: "Last run", value: "lastRun" },
  { label: "Cost", value: "cost" },
  { label: "Traces", value: "traces" },
];

/** Picks what the agent list is ordered by; the pick lives in the address as `sort=`. */
export function AgentSortMenu({ measure }: { measure: "runs" | "traces" }) {
  const router = useRouter();
  const value = agentSortOf(router.query);
  const pick = (next: AgentSort) => {
    const kept = Object.entries(router.query).filter(([key]) => key !== "sort");
    router.replace(
      {
        pathname: router.pathname,
        query: Object.fromEntries(
          next === "traces" ? kept : [...kept, ["sort", next]],
        ),
      },
      undefined,
      { shallow: true },
    );
  };
  return (
    <DropdownMenu
      ariaLabel="Sort agents"
      placement="bottom-end"
      items={SORT_OPTIONS.map((option) => ({
        type: "radio" as const,
        id: option.value,
        title:
          option.value === "traces" && measure === "runs"
            ? "Runs"
            : option.label,
        checked: value === option.value,
        onSelect: () => pick(option.value),
      }))}
    >
      {({ getTriggerProps }) => (
        <Button
          variant="outline"
          text="Sort"
          type="button"
          {...getTriggerProps()}
        />
      )}
    </DropdownMenu>
  );
}
