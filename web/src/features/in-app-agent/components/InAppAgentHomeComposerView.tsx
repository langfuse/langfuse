"use client";

import { type KeyboardEvent, useState } from "react";
import { CornerDownLeft } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IN_APP_AGENT_REQUEST_MAX_LENGTH } from "@/src/features/in-app-agent/lib/useNewConversationRequest";
import {
  IN_APP_AGENT_HOME_STARTER_GROUPS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_ICONS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS,
  type InAppAgentQuickActionContext,
  type InAppAgentStarter,
} from "@/src/features/in-app-agent/quickActions";

const HOME_STARTERS = IN_APP_AGENT_HOME_STARTER_GROUPS.flatMap(
  ({ starters }) => starters,
);

/** Home's Ask section: the question box in a tray, with the starter menus under it. */
export function InAppAgentHomeComposerView({
  request,
  onRequestChange,
  onAsk,
  askInputRef,
  onStarterPick,
}: {
  request: string;
  onRequestChange: (request: string) => void;
  onAsk: () => void;
  askInputRef?: (input: HTMLTextAreaElement | null) => void;
  /** A picked starter replaces the request; the owner of the request does that. */
  onStarterPick: (
    starter: InAppAgentStarter,
    picked: { context: InAppAgentQuickActionContext; position: number },
  ) => void;
}) {
  // The starter under the pointer or keyboard focus. Its prompt stands in for
  // the placeholder, so it only shows while the field is empty.
  const [activeStarterId, setActiveStarterId] = useState<string | null>(null);
  const promptPreview = request
    ? undefined
    : HOME_STARTERS.find((starter) => starter.id === activeStarterId)?.prompt;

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
      className="flex w-full flex-col gap-3"
    >
      <h2 id="home-ask-title" className="text-center text-2xl">
        What do you want to know?
      </h2>
      <div className="bg-muted dark:bg-tertiary flex flex-col rounded-[18px] border p-1.5 shadow-xs">
        <div className="bg-background focus-within:border-foreground/40 focus-within:ring-foreground/10 flex flex-col gap-2 rounded-[13px] border px-4 pt-4 pb-3 focus-within:ring-3">
          <div className="relative">
            {/* A previewed prompt can be longer than the field, and a
                placeholder cannot be cut off cleanly, so the preview is its
                own clamped text. */}
            {promptPreview ? (
              <p
                aria-hidden
                className="text-foreground-tertiary pointer-events-none absolute inset-0 line-clamp-3 text-base"
              >
                {promptPreview}
              </p>
            ) : null}
            <textarea
              ref={askInputRef}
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
              className="ph-no-capture placeholder:text-foreground-tertiary block h-16 w-full resize-none border-0 bg-transparent p-0 text-base outline-none focus:ring-0"
            />
          </div>
          <div className="flex justify-end">
            {/* Looks the same while disabled; an empty question is not sent. */}
            <button
              type="button"
              aria-label="Ask Halo (⌘ ↵)"
              disabled={!request.trim()}
              onClick={onAsk}
              className="bg-link/10 text-link enabled:hover:bg-link/15 focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10 inline-flex size-8.5 items-center justify-center rounded-[9px] transition-colors focus-visible:ring-3 focus-visible:inset-ring focus-visible:outline-hidden"
            >
              <CornerDownLeft aria-hidden />
            </button>
          </div>
        </div>
        <div className="text-muted-foreground flex flex-wrap items-center gap-1 px-1 pt-1.5 pb-0.5">
          {IN_APP_AGENT_HOME_STARTER_GROUPS.map(({ context, starters }) => {
            const label = IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS[context];

            return (
              <DropdownMenu
                key={context}
                ariaLabel={`${label} starters`}
                activeItemId={activeStarterId}
                onActiveItemChange={setActiveStarterId}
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
              </DropdownMenu>
            );
          })}
        </div>
      </div>
    </section>
  );
}
