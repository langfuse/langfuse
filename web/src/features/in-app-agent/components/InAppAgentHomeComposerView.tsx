"use client";

import { type KeyboardEvent, useCallback, useRef, useState } from "react";
import { MessageSquare } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { Button as TriggerButton } from "@/src/components/ui/button";
import { HaloIcon } from "@/src/features/in-app-agent/components/HaloIcon";
import {
  IN_APP_AGENT_QUICK_ACTION_CONTEXTS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_ICONS,
  IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS,
  getInAppAgentQuickActions,
  type InAppAgentQuickActionContext,
} from "@/src/features/in-app-agent/quickActions";

type HomeStarter = { id: string; label: string; prompt: string };

// Home's own wording for the Observe group; the other groups use the
// assistant's quick actions as they are.
const HOME_OBSERVE_STARTERS: readonly HomeStarter[] = [
  {
    id: "home-failure-patterns",
    label: "Failure patterns",
    prompt:
      "Run a structured error analysis on failed traces. Group failures by cause, show counts, and link an example trace for each group.",
  },
  {
    id: "home-recent-activity",
    label: "Recent activity",
    prompt:
      "Summarize what changed in this project recently: new trace names, shifts in volume, and new models or prompts in use.",
  },
  {
    id: "home-unusual-patterns",
    label: "Unusual patterns",
    prompt:
      "Find unusual patterns in traces, such as spikes in latency, error rate or token use, and show when each one started.",
  },
  {
    id: "home-cost-changes",
    label: "Cost changes",
    prompt:
      "Explain how model costs changed. Break the change down by model and trace name, and flag the biggest drivers.",
  },
];

const HOME_STARTER_GROUPS: ReadonlyArray<{
  context: InAppAgentQuickActionContext;
  starters: readonly HomeStarter[];
}> = IN_APP_AGENT_QUICK_ACTION_CONTEXTS.map((context) => ({
  context,
  starters:
    context === "observability"
      ? HOME_OBSERVE_STARTERS
      : getInAppAgentQuickActions(context),
}));

const ASK_SHORTCUT = { keys: ["Mod", "Enter"] } as const;
const LOADING_CHAT_TITLE_LENGTHS = [28, 40, 20];

type HomeChat = { id: string; title: string };

function ContinueList({
  chats,
  isLoading,
  onOpenChat,
}: {
  chats: HomeChat[];
  isLoading: boolean;
  onOpenChat: (chatId: string) => void;
}) {
  return (
    <section aria-labelledby="home-continue-title" className="-mx-2 py-2">
      <h3
        id="home-continue-title"
        className="text-muted-foreground px-2 py-1 text-xs font-bold"
      >
        Continue
      </h3>
      {isLoading ? (
        <div aria-hidden>
          {LOADING_CHAT_TITLE_LENGTHS.map((length) => (
            <div key={length} className="flex h-6 items-center px-2 text-sm">
              <SkeletonText length={length} />
            </div>
          ))}
        </div>
      ) : (
        <ul>
          {chats.map((chat) => (
            <li key={chat.id}>
              <button
                type="button"
                className="hover:bg-muted flex h-6 w-full items-center gap-2 rounded-md px-2 text-left text-sm"
                onClick={() => {
                  onOpenChat(chat.id);
                }}
              >
                <MessageSquare size="base" color="muted" aria-hidden />
                <span className="min-w-0 truncate" title={chat.title}>
                  {chat.title}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Home's Ask section: the question box, its starters and the latest chats. */
export function InAppAgentHomeComposerView({
  request,
  onRequestChange,
  onAsk,
  askInputRef,
  onStarterPicked,
  recentChats,
  isLoadingRecentChats,
  onOpenChat,
}: {
  request: string;
  onRequestChange: (request: string) => void;
  onAsk: () => void;
  askInputRef?: (input: HTMLTextAreaElement | null) => void;
  onStarterPicked: (picked: {
    starterId: string;
    context: InAppAgentQuickActionContext;
    position: number;
  }) => void;
  recentChats: HomeChat[];
  isLoadingRecentChats: boolean;
  onOpenChat: (chatId: string) => void;
}) {
  // Prompt of the starter under the pointer or keyboard focus. It stands in
  // for the placeholder, so it only shows while the field is empty.
  const [previewedPrompt, setPreviewedPrompt] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const setInputRef = useCallback(
    (input: HTMLTextAreaElement | null) => {
      inputRef.current = input;
      askInputRef?.(input);
    },
    [askInputRef],
  );
  const promptPreview = request ? null : previewedPrompt;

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
      className="mx-auto flex w-full max-w-3xl flex-col gap-3.5"
    >
      <h2
        id="home-ask-title"
        className="flex items-center justify-center gap-2 pb-2.5 text-3xl font-bold"
      >
        <HaloIcon variant="heading" />
        <span>What do you want to know?</span>
      </h2>
      <div className="bg-card border-border-contrast focus-within:border-foreground/40 focus-within:ring-foreground/10 flex flex-col rounded-xl border shadow-md focus-within:ring-3">
        <div className="relative">
          {/* A previewed prompt can be longer than the field, and a
              placeholder cannot be cut off cleanly, so the preview is its
              own clamped text. */}
          {promptPreview ? (
            <p
              aria-hidden
              className="text-foreground-tertiary pointer-events-none absolute inset-x-0 top-0 line-clamp-2 px-4 pt-4 text-lg leading-relaxed"
            >
              {promptPreview}
            </p>
          ) : null}
          <textarea
            ref={setInputRef}
            aria-label="Question for Langfuse"
            autoComplete="off"
            maxLength={4000}
            rows={2}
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
            className="placeholder:text-foreground-tertiary block min-h-18 w-full resize-none border-0 bg-transparent px-4 pt-4 pb-1 text-lg leading-relaxed outline-none focus:ring-0"
          />
        </div>
        <div className="flex justify-end p-2">
          <Button
            text="Ask"
            shortcut={ASK_SHORTCUT}
            disabled={!request.trim()}
            onClick={onAsk}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {HOME_STARTER_GROUPS.map(({ context, starters }) => {
          const GroupIcon = IN_APP_AGENT_QUICK_ACTION_CONTEXT_ICONS[context];
          const label = IN_APP_AGENT_QUICK_ACTION_CONTEXT_LABELS[context];

          return (
            <DropdownMenu
              key={context}
              ariaLabel={`${label} starters`}
              onActiveItemChange={(starterId) => {
                setPreviewedPrompt(
                  starters.find((starter) => starter.id === starterId)
                    ?.prompt ?? null,
                );
              }}
              items={starters.map((starter, position) => ({
                type: "item" as const,
                id: starter.id,
                title: starter.label,
                onClick: () => {
                  onStarterPicked({ starterId: starter.id, context, position });
                  onRequestChange(starter.prompt);
                  // After the closing menu has handed focus back to its
                  // trigger, so the field keeps it.
                  window.requestAnimationFrame(() => {
                    inputRef.current?.focus();
                  });
                },
              }))}
            >
              {({ getTriggerProps }) => (
                <TriggerButton
                  {...getTriggerProps()}
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="h-7 gap-1.5 px-2 text-xs"
                >
                  <GroupIcon size="base" color="inherit" aria-hidden />
                  <span>{label}</span>
                  <DropdownIndicator size="sm" />
                </TriggerButton>
              )}
            </DropdownMenu>
          );
        })}
      </div>
      {isLoadingRecentChats || recentChats.length > 0 ? (
        <ContinueList
          chats={recentChats}
          isLoading={isLoadingRecentChats}
          onOpenChat={onOpenChat}
        />
      ) : null}
    </section>
  );
}
