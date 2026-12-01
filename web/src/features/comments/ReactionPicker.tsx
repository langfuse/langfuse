/* eslint-disable @repo/no-abstracted-overlay-trigger -- The reaction control owns both its trigger and the emoji panel. Callers do not supply a different trigger. */
import { EmojiPicker } from "@/src/components/design-system/EmojiPicker/EmojiPicker";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/src/components/ui/popover";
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
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <IconButton
          disabled={disabled}
          icon={SmilePlusIcon}
          label="Add reaction"
          size="sm"
          variant="ghost"
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        // Inline max-height wins over the shared popover cap. A scrollbar on that
        // cap narrows the fixed grid and clips the last column. The picker scrolls itself.
        className="w-fit min-w-0 overflow-y-visible border-none bg-transparent p-0 shadow-none"
        style={{ maxHeight: "none" }}
      >
        <EmojiPicker
          onSelect={(emoji) => {
            onEmojiSelect(emoji);
            setIsOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
