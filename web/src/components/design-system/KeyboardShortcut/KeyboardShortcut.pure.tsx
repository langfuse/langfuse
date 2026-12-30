import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

const subscribeToPlatform = () => () => undefined;
const getIsMac = () => navigator.userAgent.includes("Mac");
const getServerIsMac = () => false;

type LetterKey =
  | "A"
  | "B"
  | "C"
  | "D"
  | "E"
  | "F"
  | "G"
  | "H"
  | "I"
  | "J"
  | "K"
  | "L"
  | "M"
  | "N"
  | "O"
  | "P"
  | "Q"
  | "R"
  | "S"
  | "T"
  | "U"
  | "V"
  | "W"
  | "X"
  | "Y"
  | "Z";

type DigitKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9";

export type KeyboardKey =
  | LetterKey
  | DigitKey
  | "?"
  | "Mod"
  | "Control"
  | "Alt"
  | "Shift"
  | "Meta"
  | "Enter"
  | "Escape"
  | "Tab"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Space"
  | "Backspace"
  | "Delete";

const keyboardKeyLabels: Partial<Record<KeyboardKey, string>> = {
  Control: "Ctrl",
  Alt: "Alt",
  Shift: "Shift",
  Meta: "⌘",
  Enter: "↵",
  Escape: "Esc",
  Tab: "Tab",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Space: "Space",
  Backspace: "⌫",
  Delete: "Del",
};

function getKeyboardKeyLabel(key: KeyboardKey, isMac: boolean) {
  if (key === "Mod") {
    return isMac ? "⌘" : "Ctrl";
  }

  if (isMac && key === "Shift") {
    return "⇧";
  }

  if (isMac && key === "Alt") {
    return "⌥";
  }

  return keyboardKeyLabels[key] ?? key;
}

const keyboardShortcutVariants = cva(
  "pointer-events-none inline-flex items-center justify-center gap-1 rounded-sm align-middle font-mono leading-none font-normal select-none",
  {
    variants: {
      variant: {
        default: "bg-transparent text-foreground-tertiary",
        subtle: "bg-transparent text-foreground-tertiary",
        inverse: "bg-transparent text-primary-foreground",
        // Takes the surrounding text color, for a label on a fill.
        inherit: "bg-transparent",
        keycap: "border bg-muted px-1 text-muted-foreground",
      },
      size: {
        default: "h-5 min-w-5 text-xs",
        sm: "h-4 min-w-4 px-1 text-[10px]",
        xs: "h-3.5 min-w-3.5 px-1 text-[9px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

/**
 * Draws symbol labels larger than the letters, with their line box pinned to the
 * chip's height, in the UI font: the mono font lacks ⇧ and ⌥, and fallback
 * fonts draw them in mismatched weights.
 */
const symbolSizeClass = {
  default: "font-sans text-base leading-none",
  sm: "font-sans text-xs leading-none",
  xs: "font-sans text-xs leading-none",
} as const;

/** These fill their em box, so they keep the letters' size. */
const FULL_HEIGHT_SYMBOLS = new Set(["⇧", "⌥"]);

export type KeyboardShortcutProps = {
  ref?: React.Ref<HTMLElement>;
  title?: string;
  keys: readonly [KeyboardKey, ...KeyboardKey[]];
} & VariantProps<typeof keyboardShortcutVariants>;

export function KeyboardShortcut({
  ref,
  keys,
  title,
  variant = "default",
  size,
}: KeyboardShortcutProps) {
  const isMac = React.useSyncExternalStore(
    subscribeToPlatform,
    getIsMac,
    getServerIsMac,
  );

  return (
    <kbd
      ref={ref}
      className={keyboardShortcutVariants({ variant, size })}
      title={title}
    >
      {keys.map((key, index) => {
        const label = getKeyboardKeyLabel(key, isMac);
        const isSymbol = /^[^\p{L}\p{N}]$/u.test(label);
        const symbolClassName = FULL_HEIGHT_SYMBOLS.has(label)
          ? "font-sans"
          : symbolSizeClass[size ?? "default"];
        return (
          <span key={index} className={isSymbol ? symbolClassName : undefined}>
            {label}
          </span>
        );
      })}
    </kbd>
  );
}
