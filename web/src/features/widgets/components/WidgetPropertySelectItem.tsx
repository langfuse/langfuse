/* eslint-disable @repo/component-file-structure */
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import * as React from "react";

interface PropertyHoverCardProps {
  label: string;
  description?: string;
  children: React.ReactElement<React.HTMLProps<HTMLElement>>;
}

export const PropertyHoverCard = ({
  label,
  description,
  children,
}: PropertyHoverCardProps) => {
  return (
    <HoverCard
      openDelay={0}
      closeDelay={0}
      hideWhenDetached
      placement="right-start"
      content={
        <div className="w-64 p-3">
          <div className="mb-1 text-sm font-bold">{label}</div>
          {description && <p className="text-xs leading-snug">{description}</p>}
        </div>
      }
    >
      {/* Anchors the card on the item itself, not a full-width wrapper. */}
      {({ getTriggerProps }) =>
        React.cloneElement(children, getTriggerProps(children.props))
      }
    </HoverCard>
  );
};
