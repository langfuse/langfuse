import { useEffect, useRef, useState, type ComponentProps } from "react";
import { type FilterState } from "@langfuse/shared";
import { WandSparkles } from "@langfuse/icons";
import { FilterBuilderEditor } from "../FilterBuilderEditor/FilterBuilderEditor";
import { FloatingController } from "../FloatingController/FloatingController";
import { Banner } from "../Banner/Banner";
import { Button } from "../Button/Button";

type EditorProps = ComponentProps<typeof FilterBuilderEditor>;
type EditorAnalyticsEvent = Parameters<
  NonNullable<EditorProps["onAnalyticsEvent"]>
>[0];

type AiFilterGenerationConfig =
  | {
      status: "enabled";
      generate: (prompt: string) => Promise<FilterState>;
      disabled?: boolean;
    }
  | { status: "disabled"; onOpenSettings?: () => void };

export function FilterBuilderDropdown({
  value,
  onChange,
  onAnalyticsEvent,
  aiFilterGeneration,
  children,
  ...editorProps
}: Pick<EditorProps, "columns"> & {
  /** Applied filters. An open draft is seeded on open and survives value updates. */
  value: FilterState;
  onChange: EditorProps["onFiltersChange"];
  // TODO: Remove aiFilterGeneration when dropping support for v3.
  aiFilterGeneration: AiFilterGenerationConfig | false;
  onAnalyticsEvent?: (
    event:
      | EditorAnalyticsEvent
      | { type: "opened" }
      | { type: "closed"; filterCount: number },
  ) => void;
  children: (
    controls: Parameters<
      ComponentProps<typeof FloatingController>["children"]
    >[0] & {
      open: boolean;
      clear: () => void;
    },
  ) => ReturnType<ComponentProps<typeof FloatingController>["children"]>;
}) {
  const [open, setOpen] = useState(false);
  const [replacement, setReplacement] = useState<{
    filters: FilterState;
    version: number;
  }>();
  const [expanded, setExpanded] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const generationVisible = open && aiFilterGeneration !== false;
  const [wasGenerationVisible, setWasGenerationVisible] =
    useState(generationVisible);
  if (wasGenerationVisible !== generationVisible) {
    setWasGenerationVisible(generationVisible);
    if (!generationVisible) {
      setExpanded(false);
      setPrompt("");
      setError(undefined);
      setPending(false);
    }
  }
  useEffect(() => {
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [generationVisible]);

  const canGenerate =
    aiFilterGeneration !== false &&
    aiFilterGeneration.status === "enabled" &&
    !aiFilterGeneration.disabled &&
    !!prompt.trim() &&
    !pending;

  const generate = async () => {
    if (
      aiFilterGeneration === false ||
      aiFilterGeneration.status !== "enabled" ||
      !canGenerate ||
      request.current
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(undefined);
    try {
      const filters = await aiFilterGeneration.generate(prompt.trim());
      if (controller.signal.aborted) return;
      if (filters.length === 0) {
        setError("Failed to generate filters, try again");
        return;
      }
      setReplacement((previous) => ({
        filters,
        version: (previous?.version ?? 0) + 1,
      }));
      onChange(filters);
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

  const toggleLabel = expanded ? "Cancel" : "Create Filter with AI";

  const count = value.length;

  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      request.current?.abort();
      request.current = null;
      setReplacement(undefined);
    }
    onAnalyticsEvent?.(
      nextOpen
        ? { type: "opened" }
        : { type: "closed", filterCount: value.length },
    );
  };

  const clear = () => {
    if (open) onOpenChange(false);
    onAnalyticsEvent?.({ type: "cleared", clearedCount: count });
    onChange([]);
  };

  return (
    <FloatingController
      open={open}
      interaction="click"
      placement="bottom-start"
      isScrollable
      onOpenChange={onOpenChange}
      renderContent={(props) => (
        <div
          {...props}
          className="ph-no-capture bg-popover text-popover-foreground grid w-[34rem] max-w-[calc(100vw-2rem)] gap-2 overflow-auto rounded-lg border p-3 shadow-md"
        >
          {open && aiFilterGeneration && (
            <div className="grid gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={
                  pending ||
                  (aiFilterGeneration.status === "disabled" &&
                    !aiFilterGeneration.onOpenSettings)
                }
                onClick={
                  aiFilterGeneration.status === "disabled"
                    ? aiFilterGeneration.onOpenSettings
                    : () => setExpanded(!expanded)
                }
                icon={WandSparkles}
                text={
                  aiFilterGeneration.status === "disabled"
                    ? "AI Filters: Enable in Organization Settings (Admin Only)"
                    : toggleLabel
                }
              />
              {expanded && aiFilterGeneration.status === "enabled" && (
                <>
                  <textarea
                    className="border-input bg-background ring-offset-background placeholder:text-muted-foreground focus-visible:ring-ring disabled:bg-muted/50 min-h-20 w-full rounded-md border px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden disabled:cursor-not-allowed"
                    aria-label="Describe the filters you want to apply"
                    placeholder="Describe the filters you want to apply..."
                    value={prompt}
                    disabled={pending}
                    onChange={(event) => {
                      setPrompt(event.target.value);
                      setError(undefined);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && event.ctrlKey) {
                        event.preventDefault();
                        generate();
                      }
                    }}
                  />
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
          )}
          <FilterBuilderEditor
            key={replacement?.version ?? 0}
            {...editorProps}
            onFiltersChange={onChange}
            initialFilters={replacement?.filters ?? value}
            onAnalyticsEvent={onAnalyticsEvent}
          />
        </div>
      )}
    >
      {(controls) => children({ ...controls, open, clear })}
    </FloatingController>
  );
}
