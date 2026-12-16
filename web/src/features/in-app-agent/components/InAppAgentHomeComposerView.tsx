"use client";

import {
  type KeyboardEvent,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";
import { CornerDownLeft } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { ControlledDropdownMenu } from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { IN_APP_AGENT_REQUEST_MAX_LENGTH } from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import {
  IN_APP_AGENT_HOME_STARTER_GROUPS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_ICONS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS,
  type InAppAgentQuickActionContext,
  type InAppAgentStarter,
} from "@/src/features/in-app-agent/quickActions";
import { useResizeObserver } from "@/src/hooks/useResizeObserver.pure";

const HOME_STARTERS = IN_APP_AGENT_HOME_STARTER_GROUPS.flatMap(
  ({ starters }) => starters,
);

/** Home's Ask section: the question box in a tray, with the starter menus under it. */
export function InAppAgentHomeComposerView({
  request,
  onRequestChange,
  onAsk,
  askInputRef,
  onFieldGrowthChange,
  onStarterPick,
}: {
  request: string;
  onRequestChange: (request: string) => void;
  onAsk: () => void;
  askInputRef?: (input: HTMLTextAreaElement | null) => void;
  /** Height the field has grown past its resting size, in px. */
  onFieldGrowthChange?: (growthPx: number) => void;
  /** A picked starter replaces the request; the owner of the request does that. */
  onStarterPick: (
    starter: InAppAgentStarter,
    picked: { context: InAppAgentQuickActionContext; position: number },
  ) => void;
}) {
  const askFieldId = useId();
  const fieldRef = useRef<HTMLTextAreaElement | null>(null);

  const reportFieldGrowth = useCallback(() => {
    const field = fieldRef.current;
    if (!field || !onFieldGrowthChange) {
      return;
    }

    const restingHeight = parseFloat(getComputedStyle(field).minHeight) || 0;
    onFieldGrowthChange(Math.max(0, field.offsetHeight - restingHeight));
  }, [onFieldGrowthChange]);
  useResizeObserver(fieldRef, reportFieldGrowth);

  // The starter under the pointer or keyboard focus. Its prompt stands in for
  // the placeholder, so it only shows while the field is empty.
  const [activeStarter, setActiveStarter] = useState<{
    context: InAppAgentQuickActionContext;
    id: string;
  } | null>(null);
  const [openStarterContext, setOpenStarterContext] =
    useState<InAppAgentQuickActionContext | null>(null);
  // Only the open menu's highlight counts, so a closed menu leaves no preview.
  const previewedStarterId =
    activeStarter?.context === openStarterContext
      ? activeStarter?.id
      : undefined;
  const promptPreview = request
    ? undefined
    : HOME_STARTERS.find((starter) => starter.id === previewedStarterId)
        ?.prompt;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === "Enter" &&
      (event.metaKey || event.ctrlKey) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      onAsk();
    }
  };

  return (
    <section
      aria-labelledby="home-ask-title"
      className="flex w-full flex-col gap-7"
    >
      <h2 id="home-ask-title" className="text-center text-3xl font-bold">
        What do you want to know?
      </h2>
      {/* The tray shows as a thin rim around the card and as the strip of
          starter menus under it. */}
      <div className="bg-surface-section flex flex-col rounded-2xl p-1 shadow-xs">
        {/* A label, so a click anywhere in the card lands in the field. */}
        <label
          htmlFor={askFieldId}
          className="bg-background focus-within:border-foreground/40 focus-within:ring-foreground/10 flex cursor-text flex-col gap-1 rounded-xl border p-3.5 focus-within:ring-3"
        >
          <div className="pl-1.5">
            <div className="relative">
              {/* A previewed prompt can be longer than the field, and a
                  placeholder cannot be cut off cleanly, so the preview is its
                  own clamped text. */}
              {promptPreview ? (
                <p
                  aria-hidden
                  className="text-foreground-tertiary pointer-events-none absolute inset-x-0 top-0 line-clamp-2 text-base"
                >
                  {promptPreview}
                </p>
              ) : null}
              {/* Grows with the question up to eight lines, then scrolls. */}
              <textarea
                ref={(field) => {
                  fieldRef.current = field;
                  askInputRef?.(field);
                }}
                id={askFieldId}
                aria-label="Question for Langfuse"
                autoComplete="off"
                maxLength={IN_APP_AGENT_REQUEST_MAX_LENGTH}
                placeholder={
                  promptPreview
                    ? undefined
                    : "Ask about your traces, costs or scores…"
                }
                value={request}
                onChange={(event) => {
                  onRequestChange(event.target.value);
                }}
                onKeyDown={handleKeyDown}
                className="ph-no-capture placeholder:text-foreground-tertiary block field-sizing-content max-h-42 min-h-12 w-full resize-none border-0 bg-transparent p-0 text-base outline-none focus:ring-0"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <IconButton
              icon={CornerDownLeft}
              label="Ask Halo (⌘ ↵)"
              variant="secondary"
              disabled={!request.trim()}
              onClick={onAsk}
            />
          </div>
        </label>
        <div className="text-muted-foreground flex flex-wrap items-center gap-1 px-1 pt-1.5 pb-0.5">
          {IN_APP_AGENT_HOME_STARTER_GROUPS.map(({ context, starters }) => {
            const label = IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS[context];

            return (
              <ControlledDropdownMenu
                key={context}
                ariaLabel={`${label} starters`}
                open={openStarterContext === context}
                onOpenChange={(open) => {
                  if (open) {
                    setOpenStarterContext(context);
                  } else {
                    // Another menu may have opened already; only close this one.
                    setOpenStarterContext((current) =>
                      current === context ? null : current,
                    );
                  }
                }}
                activeItemId={
                  activeStarter?.context === context ? activeStarter.id : null
                }
                onActiveItemChange={(itemId) => {
                  // A menu that just closed still reports "none"; that must
                  // not clear the highlight of the menu open now.
                  setActiveStarter((current) => {
                    if (itemId !== null) {
                      return { context, id: itemId };
                    }
                    return current?.context === context ? null : current;
                  });
                }}
                items={starters.map((starter, position) => ({
                  type: "item" as const,
                  id: starter.id,
                  title: starter.label,
                  onClick: () => {
                    onStarterPick(starter, { context, position });
                  },
                }))}
              >
                {({ getTriggerProps }) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={IN_APP_AGENT_QUICK_ACTION_CONTEXT_ICONS[context]}
                    text={label}
                    {...getTriggerProps()}
                  />
                )}
              </ControlledDropdownMenu>
            );
          })}
        </div>
      </div>
    </section>
  );
}
