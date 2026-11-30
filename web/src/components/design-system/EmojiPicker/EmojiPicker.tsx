"use client";

import { EmojiPicker as VendoredEmojiPicker } from "@ferrucc-io/emoji-picker";

import styles from "./EmojiPicker.module.css";

// Eight 32px buttons plus padding and a classic scrollbar fit in `w-80`.
// The library default (12 × 28px) is wider than that panel, so the last column clips.
const EMOJIS_PER_ROW = 8;
const EMOJI_SIZE = 32;
const LIST_HEIGHT = 256;

const INPUT_CLASS_NAME =
  "border-input bg-background text-foreground placeholder:text-muted-foreground h-8 rounded-md border text-sm shadow-none focus:border-transparent focus:ring-2 focus:ring-ring";

type EmojiPickerProps = {
  onSelect: (emoji: string) => void;
};

function EmojiCategoryHeader({ content }: { content: string }) {
  return (
    <div className="bg-muted text-muted-foreground flex h-full items-center px-3 text-xs font-medium">
      {content}
    </div>
  );
}

export function EmojiPicker({ onSelect }: EmojiPickerProps) {
  return (
    <VendoredEmojiPicker
      className={`${styles.surface} border-border bg-popover text-popover-foreground h-auto w-80 overflow-hidden rounded-lg border shadow-md outline-hidden focus:ring-0`}
      emojiSize={EMOJI_SIZE}
      emojisPerRow={EMOJIS_PER_ROW}
      onEmojiSelect={onSelect}
      renderHeader={({ content }) => <EmojiCategoryHeader content={content} />}
    >
      <VendoredEmojiPicker.Header className="border-border bg-popover border-b">
        <VendoredEmojiPicker.Input
          className={INPUT_CLASS_NAME}
          placeholder="Search emoji..."
        />
      </VendoredEmojiPicker.Header>
      <VendoredEmojiPicker.Group className="bg-popover">
        <VendoredEmojiPicker.List containerHeight={LIST_HEIGHT} />
      </VendoredEmojiPicker.Group>
    </VendoredEmojiPicker>
  );
}
