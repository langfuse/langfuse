import { useState, type ComponentProps, type ReactElement } from "react";
import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";

type TopicsPinnableHoverCardProps = {
  /** The trigger; spread `getTriggerProps` on a button, `pinned` sets its pressed state. */
  children: (controls: {
    getTriggerProps: Parameters<
      ComponentProps<typeof ControlledHoverCard>["children"]
    >[0]["getTriggerProps"];
    pinned: boolean;
  }) => ReactElement;
  /** `close` unpins and hides the card, e.g. after a choice inside it. */
  renderContent: (close: () => void) => ReactElement;
  placement?: ComponentProps<typeof ControlledHoverCard>["placement"];
};

/** Opens on hover; a click pins it open until the trigger is clicked again. */
export function TopicsPinnableHoverCard({
  children,
  renderContent,
  placement = "bottom-start",
}: TopicsPinnableHoverCardProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  function close() {
    setPinned(false);
    setHovered(false);
  }
  return (
    <ControlledHoverCard
      open={pinned || hovered}
      onOpenChange={setHovered}
      openDelay={100}
      placement={placement}
      content={renderContent(close)}
    >
      {({ getTriggerProps }) =>
        children({
          getTriggerProps: (props) =>
            getTriggerProps({
              ...props,
              onClick: () => {
                setPinned(!pinned);
                setHovered(!pinned);
              },
            }),
          pinned,
        })
      }
    </ControlledHoverCard>
  );
}
