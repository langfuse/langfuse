import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";

type PromptStepProps = {
  prompt: string;
  /** Shown after a tool was opened, since the page can't tell whether it did. */
  isOpenInHintShown: boolean;
};

/** A prompt for a coding agent in a filled block; its header and actions are the caller's. */
export function PromptStep({ prompt, isOpenInHintShown }: PromptStepProps) {
  return (
    <div className="flex flex-col gap-2">
      <CodeSection
        variant="filled"
        content={prompt}
        isCopyable={false}
        shouldWrapLines
      />
      {isOpenInHintShown ? (
        <p className="text-muted-foreground text-xs">
          Nothing happened? Copy the prompt instead.
        </p>
      ) : null}
    </div>
  );
}
