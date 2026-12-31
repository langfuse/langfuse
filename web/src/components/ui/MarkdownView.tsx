/* eslint-disable @repo/no-style-props */
import { type ComponentProps } from "react";
import { useTheme } from "next-themes";
import { cn } from "@/src/utils/tailwind";
import { MarkdownViewController } from "./MarkdownViewController";
import { MarkdownViewContent } from "./MarkdownViewContent";

export function MarkdownView({
  markdown,
  audio,
  media,
  className,
  variant = "default",
  taskLists,
  enableMentions,
}: Pick<
  ComponentProps<typeof MarkdownViewController>,
  "markdown" | "audio" | "media"
> & {
  className?: string;
  /** `muted`: body text in the muted colour, headings in the foreground colour, text closer under a heading. */
  variant?: "default" | "muted";
  /** `text`: task items show `[x]` / `[ ]` as typed, not a checkbox. */
  taskLists?: ComponentProps<typeof MarkdownViewContent>["taskLists"];
  /** Render `@[Name](user:id)` comment mentions as mention badges. Comment views only; untrusted markdown keeps `user:` URLs blocked. */
  enableMentions?: ComponentProps<typeof MarkdownViewContent>["enableMentions"];
}) {
  const { forcedTheme, resolvedTheme } = useTheme();
  const theme = forcedTheme ?? resolvedTheme;

  return (
    <MarkdownViewController markdown={markdown} audio={audio} media={media}>
      {(state) => (
        <div
          className={cn(
            "io-message-content ph-no-capture px-1 pt-1 pb-2",
            className,
          )}
          key={theme}
        >
          <MarkdownViewContent
            state={state}
            muted={variant === "muted"}
            taskLists={taskLists}
            enableMentions={enableMentions}
          />
        </div>
      )}
    </MarkdownViewController>
  );
}
