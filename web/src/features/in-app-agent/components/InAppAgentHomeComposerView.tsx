"use client";

import {
  type KeyboardEvent,
  useCallback,
  useId,
  useRef,
  useState,
} from "react";

import { BotMessageSquare, type IconComponent } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { KeyboardShortcut } from "@/src/components/design-system/KeyboardShortcut/KeyboardShortcut";
import { ControlledDropdownMenu } from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { InAppAgentAskButton } from "@/src/features/in-app-agent/components/InAppAgentAskButton";
import { commitsImeComposition } from "@/src/utils/commitsImeComposition.pure";
import { IN_APP_AGENT_REQUEST_MAX_LENGTH } from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import {
  IN_APP_AGENT_HOME_STARTER_GROUPS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_ICONS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS,
  type InAppAgentQuickActionContext,
  type InAppAgentStarter,
} from "@/src/features/in-app-agent/quickActions";
import { useResizeObserver } from "@/src/hooks/useResizeObserver.pure";
import { cn } from "@/src/utils/tailwind";

const HOME_STARTERS = IN_APP_AGENT_HOME_STARTER_GROUPS.flatMap(
  ({ starters }) => starters,
);

type ResultGroup = {
  heading: string;
  icon: IconComponent;
  items: { id: string; name: string; url: string }[];
};

const RESULT_ROW =
  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-sm";

/**
 * Home's one box: it asks Halo and finds things by name, in a tray with the
 * starter menus under it.
 */
export function InAppAgentHomeComposerView({
  request,
  onRequestChange,
  onAsk,
  askInputRef,
  onFieldGrowthChange,
  onStarterPick,
  results,
  onResultOpen,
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
  /** Things whose name matches the request; with them the box also searches. */
  results?: ResultGroup[];
  onResultOpen?: (url: string) => void;
}) {
  const askFieldId = useId();
  const resultsId = useId();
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

  // The highlighted result, by url so it stays put while groups load; null is
  // the row that asks Halo.
  const [activeUrl, setActiveUrl] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const resultUrls = (results ?? []).flatMap(({ items }) =>
    items.map((item) => item.url),
  );
  // Without a match the list stays shut, so the starter menus stay in reach.
  const showResults =
    resultUrls.length > 0 && focused && !dismissed && request.trim() !== "";
  // In a question of several lines the arrows move the caret instead.
  const arrowsPickRows = !request.includes("\n");
  // Row 0 asks Halo; the rows after it open a result.
  const pickedRow =
    arrowsPickRows && activeUrl !== null
      ? resultUrls.indexOf(activeUrl) + 1
      : 0;
  const rowId = (row: number) => `${resultsId}-${row}`;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (showResults && !commitsImeComposition(event.nativeEvent)) {
      if (
        arrowsPickRows &&
        (event.key === "ArrowDown" || event.key === "ArrowUp")
      ) {
        event.preventDefault();
        const rows = resultUrls.length + 1;
        const step = event.key === "ArrowDown" ? 1 : rows - 1;
        const nextRow = (pickedRow + step) % rows;
        setActiveUrl(nextRow === 0 ? null : resultUrls[nextRow - 1]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setDismissed(true);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && pickedRow > 0) {
        event.preventDefault();
        onResultOpen?.(resultUrls[pickedRow - 1]);
        return;
      }
    }
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !commitsImeComposition(event.nativeEvent)
    ) {
      event.preventDefault();
      onAsk();
    }
  };

  return (
    <section aria-label="Search or ask Halo" className="w-full">
      {/* The tray shows as a thin rim around the card and as the strip of
          starter menus under it. */}
      <div className="bg-surface-section relative flex flex-col rounded-2xl p-1 shadow-xs">
        <div className="relative">
          {/* A label, so a click anywhere in the card lands in the field. */}
          <label
            htmlFor={askFieldId}
            className="bg-background focus-within:border-foreground/40 focus-within:ring-foreground/10 flex cursor-text items-end gap-3 rounded-xl border p-3.5 pl-5 focus-within:ring-3"
          >
            <div className="relative min-w-0 flex-1 py-0.5">
              {/* A previewed prompt can be longer than the field, and a
                  placeholder cannot be cut off cleanly, so the preview is its
                  own clamped text. */}
              {promptPreview ? (
                <p
                  aria-hidden
                  className="text-foreground-tertiary pointer-events-none absolute inset-x-0 top-0.5 line-clamp-1 text-base"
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
                role="combobox"
                aria-label="Question for Langfuse"
                aria-autocomplete="list"
                aria-expanded={showResults}
                aria-controls={resultsId}
                aria-activedescendant={
                  showResults ? rowId(pickedRow) : undefined
                }
                autoComplete="off"
                maxLength={IN_APP_AGENT_REQUEST_MAX_LENGTH}
                placeholder={promptPreview ? undefined : "Search or ask Halo"}
                value={request}
                onChange={(event) => {
                  onRequestChange(event.target.value);
                  setActiveUrl(null);
                  setDismissed(false);
                }}
                onFocus={() => {
                  setFocused(true);
                }}
                onBlur={() => {
                  setFocused(false);
                }}
                onKeyDown={handleKeyDown}
                className="ph-no-capture placeholder:text-foreground-tertiary block field-sizing-content max-h-42 min-h-6 w-full resize-none border-0 bg-transparent p-0 text-base outline-none focus:ring-0"
              />
            </div>
            <InAppAgentAskButton disabled={!request.trim()} onClick={onAsk} />
          </label>
          {showResults ? (
            // Keeps focus in the field, so a click on a row is not a blur first.
            <div
              id={resultsId}
              role="listbox"
              aria-label="Results"
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              className="bg-popover text-popover-foreground absolute -inset-x-1 top-full z-1 mt-1 flex flex-col rounded-xl border p-1 shadow-md"
            >
              <button
                type="button"
                id={rowId(0)}
                role="option"
                aria-selected={pickedRow === 0}
                tabIndex={-1}
                onClick={onAsk}
                onMouseMove={() => {
                  setActiveUrl(null);
                }}
                className={cn(RESULT_ROW, pickedRow === 0 && "bg-muted")}
              >
                <BotMessageSquare size="base" color="muted" aria-hidden />
                <span
                  title={request.trim()}
                  className="ph-no-capture min-w-0 flex-1 truncate"
                >
                  Ask Halo “{request.trim()}”
                </span>
                <KeyboardShortcut keys={["Enter"]} />
              </button>
              {(results ?? []).map((group, groupIndex) => {
                const offset =
                  1 +
                  (results ?? [])
                    .slice(0, groupIndex)
                    .reduce((count, { items }) => count + items.length, 0);
                return (
                  <div
                    key={group.heading}
                    role="group"
                    aria-label={group.heading}
                    className="flex flex-col"
                  >
                    <span className="text-muted-foreground px-2 pt-2 pb-1 text-xs">
                      {group.heading}
                    </span>
                    {group.items.map((item, itemIndex) => {
                      const row = offset + itemIndex;
                      return (
                        <button
                          key={item.url}
                          type="button"
                          id={rowId(row)}
                          role="option"
                          aria-selected={pickedRow === row}
                          tabIndex={-1}
                          onClick={() => {
                            onResultOpen?.(item.url);
                          }}
                          onMouseMove={() => {
                            setActiveUrl(item.url);
                          }}
                          className={cn(
                            RESULT_ROW,
                            pickedRow === row && "bg-muted",
                          )}
                        >
                          <group.icon size="base" color="muted" aria-hidden />
                          <span
                            title={item.name}
                            className="min-w-0 flex-1 truncate"
                          >
                            {item.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-1 px-1 pt-0.5 pb-0">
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
