import { Bot } from "@langfuse/icons";

/** A run cue augments the observation's existing type icon and colour. */
export function AgentRunMarker() {
  return (
    <span
      className="text-muted-foreground inline-flex shrink-0 items-center"
      role="img"
      aria-label="Agent run"
      title="Agent run"
    >
      <Bot size="sm" />
    </span>
  );
}
