import { useLayoutEffect, useRef, useState } from "react";
import { type FilterState } from "@langfuse/shared";
import { WandSparkles } from "@langfuse/icons";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { InputControl } from "../internal/InputControl/InputControl";

export type AiFilterGenerationConfig =
  | {
      status: "enabled";
      generate: (prompt: string) => Promise<FilterState>;
      disabled?: boolean;
    }
  | { status: "disabled"; onOpenSettings?: () => void };

export function AiFilterPanel({
  config,
  onGenerated,
}: {
  config: AiFilterGenerationConfig;
  onGenerated: (filters: FilterState) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    return () => {
      // Invalidate the result at close commit, before a pending promise can apply it.
      request.current?.abort();
      request.current = null;
    };
  }, []);

  if (config.status === "disabled") {
    return (
      <Button
        type="button"
        variant="outline"
        disabled={!config.onOpenSettings}
        onClick={config.onOpenSettings}
        icon={WandSparkles}
        text="AI Filters: Enable in Organization Settings (Admin Only)"
      />
    );
  }

  const trimmedPrompt = prompt.trim();
  const canGenerate = !config.disabled && trimmedPrompt.length > 0 && !pending;

  const generate = async () => {
    if (!canGenerate || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(undefined);
    try {
      const filters = await config.generate(trimmedPrompt);
      if (controller.signal.aborted) return;
      if (filters.length === 0) {
        setError("Failed to generate filters, try again");
        return;
      }
      onGenerated(filters);
      setPrompt("");
      setExpanded(false);
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(
          error instanceof Error ? error.message : "Failed to generate filters",
        );
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(false);
      }
    }
  };

  return (
    <div className="grid gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => setExpanded(!expanded)}
        icon={WandSparkles}
        text={expanded ? "Cancel" : "Create Filter with AI"}
      />
      {expanded && (
        <>
          <InputControl contentLayout="text" height="auto" disabled={pending}>
            <textarea
              className="ph-no-capture placeholder:text-muted-foreground min-h-20 disabled:cursor-not-allowed"
              aria-label="Describe the filters you want to apply"
              placeholder="Describe the filters you want to apply..."
              value={prompt}
              disabled={pending}
              onChange={(event) => {
                setPrompt(event.target.value);
                setError(undefined);
              }}
              onKeyDown={async (event) => {
                if (event.key === "Enter" && event.ctrlKey) {
                  event.preventDefault();
                  await generate();
                }
              }}
            />
          </InputControl>
          <Button
            type="button"
            disabled={!canGenerate}
            onClick={generate}
            text={pending ? "Loading..." : "Generate filters"}
          />
          {error && <Banner variant="error">{error}</Banner>}
        </>
      )}
    </div>
  );
}
