import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";
import { isEqual } from "lodash";
import { WandSparkles } from "@langfuse/icons";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { type FilterState } from "@langfuse/shared";
import { FilterBuilderEditor } from "../FilterBuilderEditor/FilterBuilderEditor";
import { FloatingController } from "@/src/components/design-system/FloatingController/FloatingController";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider";

type EditorProps = ComponentProps<typeof FilterBuilderEditor>;
type EditorAnalyticsEvent = Parameters<
  NonNullable<EditorProps["onAnalyticsEvent"]>
>[0];

export function FilterBuilderDropdown({
  value,
  onChange,
  onAnalyticsEvent,
  aiFilterGeneration,
  replacement,
  onAfterOpenChange,
  children,
  ...editorProps
}: Pick<EditorProps, "columns"> & {
  /** Current applied filters. */
  value: FilterState;
  onChange: EditorProps["onChange"];
  aiFilterGeneration?: ComponentProps<typeof AiFilterPanel>;
  replacement?: { filters: FilterState; version: number };
  onAfterOpenChange?: (open: boolean) => void;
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
  // Option popovers stay inside the floating content so picking one is not an outside click.
  const [optionLayer, setOptionLayer] = useState<HTMLDivElement | null>(null);
  const count = value.length;

  const onOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    onAfterOpenChange?.(nextOpen);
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
          className="ph-no-capture bg-popover text-popover-foreground grid w-[38rem] max-w-[calc(100vw-2rem)] gap-2 overflow-auto rounded-lg border p-3 shadow-md"
        >
          {open && aiFilterGeneration && (
            <AiFilterPanel
              key={aiFilterGeneration.config.status}
              {...aiFilterGeneration}
            />
          )}
          <PopoverLayerProvider container={optionLayer}>
            <DropdownFilterEditor
              key={replacement?.version ?? 0}
              {...editorProps}
              onChange={onChange}
              replacement={replacement?.filters}
              value={value}
              onAnalyticsEvent={onAnalyticsEvent}
            />
          </PopoverLayerProvider>
          <div ref={setOptionLayer} className="contents" />
        </div>
      )}
    >
      {(controls) => children({ ...controls, open, clear })}
    </FloatingController>
  );
}

function DropdownFilterEditor({
  replacement,
  value,
  onChange,
  ...props
}: EditorProps & { replacement?: FilterState }) {
  const [pendingReplacement, setPendingReplacement] = useState(() => {
    if (replacement && !isEqual(replacement, value)) {
      return { filters: replacement, previousValue: value };
    }
  });

  return (
    <FilterBuilderEditor
      {...props}
      value={
        pendingReplacement && isEqual(pendingReplacement.previousValue, value)
          ? pendingReplacement.filters
          : value
      }
      onChange={(filters) => {
        setPendingReplacement(undefined);
        onChange(filters);
      }}
    />
  );
}

type AiFilterGenerationConfig =
  | {
      status: "enabled";
      generate: (prompt: string) => Promise<FilterState>;
      disabled?: boolean;
    }
  | { status: "disabled"; onOpenSettings?: () => void };

function AiFilterPanel({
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
          <Textarea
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
