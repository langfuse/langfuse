import React from "react";
import { CircleCheckIcon, CircleIcon } from "@langfuse/icons";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { Button } from "@/src/components/ui/button";
import { cn } from "@/src/utils/tailwind";

export const LabelCommandItem = (props: {
  label: string;
  selectedLabels: string[];
  setSelectedLabels: React.Dispatch<React.SetStateAction<string[]>>;
  disabled?: boolean;
  disabledReason?: string;
  onBeforeChange?: () => void;
}) => {
  const {
    label,
    selectedLabels,
    setSelectedLabels,
    disabled = false,
    disabledReason,
    onBeforeChange,
  } = props;

  const handleLabelChange = () => {
    if (disabled) return;
    onBeforeChange?.();
    setSelectedLabels((prev) => {
      return prev.includes(label)
        ? prev.filter((l) => l !== label)
        : [...prev, label];
    });
  };

  const isSelected = selectedLabels.includes(label);

  const button = (
    <Button
      type="button"
      variant="ghost"
      disabled={disabled}
      onClick={handleLabelChange}
      className={cn(
        "w-full justify-start px-2 py-1 text-sm",
        isSelected && "font-bold",
      )}
    >
      {isSelected ? (
        <CircleCheckIcon size="base" color="default" __rawClassName="mr-2" />
      ) : (
        <CircleIcon
          size="base"
          color="default"
          __rawClassName="mr-2 opacity-20"
        />
      )}
      {label}
    </Button>
  );

  if (disabled && disabledReason) {
    return (
      <DisabledActionTooltip isFullWidth label={disabledReason}>
        {button}
      </DisabledActionTooltip>
    );
  }

  return button;
};
