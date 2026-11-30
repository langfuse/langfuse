import { EmojiPicker } from "@/src/components/design-system/EmojiPicker/EmojiPicker";
import { FloatingController } from "@/src/components/design-system/FloatingController/FloatingController";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { SmilePlusIcon } from "@langfuse/icons";
import { useState } from "react";

type ReactionPickerProps = {
  onEmojiSelect: (emoji: string) => void;
  disabled?: boolean;
};

export function ReactionPicker({
  onEmojiSelect,
  disabled = false,
}: ReactionPickerProps) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <FloatingController
      enabled={!disabled}
      interaction="click"
      onOpenChange={setIsOpen}
      open={isOpen}
      placement="bottom-start"
      renderContent={(floatingProps) => (
        <div {...floatingProps}>
          <EmojiPicker
            onSelect={(emoji) => {
              onEmojiSelect(emoji);
              setIsOpen(false);
            }}
          />
        </div>
      )}
    >
      {({ getTriggerProps }) => (
        <IconButton
          {...getTriggerProps()}
          disabled={disabled}
          icon={SmilePlusIcon}
          label="Add reaction"
          size="sm"
          variant="ghost"
        />
      )}
    </FloatingController>
  );
}
