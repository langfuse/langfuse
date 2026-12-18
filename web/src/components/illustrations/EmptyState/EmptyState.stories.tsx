import preview from "../../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { EmptyState } from "./EmptyState";

const meta = preview.meta({
  component: EmptyState,
  argTypes: { children: { control: false } },
  args: {
    size: "md",
    children: null,
  } as const,
  render: ({ size }) => (
    <EmptyState size={size}>
      <EmptyState.Title level="h2">No traces yet</EmptyState.Title>
      <EmptyState.Description>
        Traces show every step your app takes: each LLM call, tool and
        retrieval, with its timing and cost.
      </EmptyState.Description>
      <EmptyState.Actions>
        <Button text="Set up tracing" />
        <Button
          text="Read the docs"
          variant="secondary"
          href="https://langfuse.com/docs/observability/overview"
        />
      </EmptyState.Actions>
    </EmptyState>
  ),
});

export const Default = meta.story({});

export const ExtraLarge = meta.story({
  args: { size: "xl" },
});
