"use client";

import { useState } from "react";
import Link from "next/link";
import { Clock, Plus, Trash2 } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { cn } from "@/src/utils/tailwind";
import {
  ConversationActivityIndicator,
  getConversationActivityLabel,
} from "../../../ConversationActivityIndicator";
import { type InAppAgentActivityState } from "@/src/features/in-app-agent/lib/inAppAgentActivity";

type HaloSecondaryNavConversation = {
  id: string;
  title: string;
  href: string;
  isActive: boolean;
  activityState?: InAppAgentActivityState;
};

type HaloSecondaryNavReport = {
  id: string;
  title: string;
  href: string;
  isActive: boolean;
};

type HaloSecondaryNavChatsSection = {
  newChatHref: string;
  isAiFeaturesOff: boolean;
  isLoading: boolean;
  conversations: readonly HaloSecondaryNavConversation[];
  hasMore: boolean;
  isLoadingMore: boolean;
  onLoadMore: () => void;
  onDeleteConversation: (conversation: { id: string; title: string }) => void;
  onEnableAiFeatures: () => void;
  /** Optional in-place handler (e.g. full-page overlay over another page). */
  onSelectNewChat?: () => void;
  /** Optional in-place handler (e.g. full-page overlay over another page). */
  onSelectConversation?: (conversationId: string) => void;
};

type HaloSecondaryNavReportsSection = {
  reports: readonly HaloSecondaryNavReport[];
  viewAllHref: string;
  isViewAllActive: boolean;
  isLoading: boolean;
};

type HaloSecondaryNavAutomationsSection = {
  href: string;
  isActive: boolean;
};

type HaloSecondaryNavProps = {
  chatsSection: HaloSecondaryNavChatsSection | null;
  reportsSection: HaloSecondaryNavReportsSection | null;
  automationsSection: HaloSecondaryNavAutomationsSection | null;
  onNavigate?: () => void;
};

const NAV_ROW_CLASS =
  "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring flex h-8 min-w-0 items-center gap-2 rounded-sm px-2 text-sm outline-hidden transition-colors focus-visible:ring-2";

const SECTION_HEADING_CLASS = "text-sidebar-foreground/70 text-xs font-bold";

const COLLAPSED_CHAT_COUNT = 10;

export function HaloSecondaryNav({
  chatsSection,
  reportsSection,
  automationsSection,
  onNavigate,
}: HaloSecondaryNavProps) {
  const [isChatListExpanded, setIsChatListExpanded] = useState(false);
  const loadedChatCount = chatsSection?.conversations.length ?? 0;
  const activeConversationIndex =
    chatsSection?.conversations.findIndex(
      (conversation) => conversation.isActive,
    ) ?? -1;
  const effectiveChatListExpanded =
    isChatListExpanded || activeConversationIndex >= COLLAPSED_CHAT_COUNT;
  const hasMoreChats = chatsSection?.hasMore ?? false;
  const hasHiddenChats = effectiveChatListExpanded
    ? hasMoreChats && !chatsSection?.isLoadingMore
    : loadedChatCount > COLLAPSED_CHAT_COUNT || hasMoreChats;
  const canShowMoreChats =
    chatsSection !== null && !chatsSection.isAiFeaturesOff && hasHiddenChats;

  const showMoreChats = () => {
    setIsChatListExpanded(true);

    if (hasMoreChats) {
      chatsSection?.onLoadMore();
    }
  };

  const renderChatsList = () => {
    if (!chatsSection) {
      return null;
    }

    if (chatsSection.isAiFeaturesOff) {
      return (
        <div className="flex flex-col gap-2 px-2 py-1.5">
          <p className="text-muted-foreground text-xs">
            Enable AI features to start and view chats.
          </p>
          <Button
            variant="outline"
            size="sm"
            shouldFill
            icon={Plus}
            text="Enable AI features"
            onClick={chatsSection.onEnableAiFeatures}
          />
        </div>
      );
    }

    if (chatsSection.isLoading && chatsSection.conversations.length === 0) {
      return (
        <div
          className="flex items-center px-2 py-2"
          role="status"
          aria-label="Loading chats"
        >
          <Spinner size="sm" />
        </div>
      );
    }

    if (chatsSection.conversations.length === 0) {
      return (
        <p className="text-muted-foreground px-2 py-1.5 text-xs">
          No chats yet.
        </p>
      );
    }

    return (
      <ul className="ph-no-capture flex flex-col gap-0.5">
        {chatsSection.conversations
          .slice(
            0,
            effectiveChatListExpanded ? undefined : COLLAPSED_CHAT_COUNT,
          )
          .map((conversation) => {
            const rowContent = (
              <>
                <span
                  className="min-w-0 flex-1 truncate"
                  title={conversation.title}
                >
                  {conversation.title}
                </span>
                {conversation.activityState ? (
                  <span className="sr-only">
                    {getConversationActivityLabel(conversation.activityState)}
                  </span>
                ) : null}
              </>
            );
            const rowClassName = cn(
              NAV_ROW_CLASS,
              "flex-1 pr-7",
              conversation.activityState && "pointer-coarse:pr-13",
            );

            return (
              <li
                key={conversation.id}
                className="group relative flex min-w-0 items-center rounded-sm"
              >
                {chatsSection.onSelectConversation ? (
                  <button
                    type="button"
                    onClick={() => {
                      chatsSection.onSelectConversation?.(conversation.id);
                      onNavigate?.();
                    }}
                    aria-current={conversation.isActive ? "page" : undefined}
                    className={cn(rowClassName, "cursor-pointer text-left")}
                  >
                    {rowContent}
                  </button>
                ) : (
                  <Link
                    href={conversation.href}
                    onClick={onNavigate}
                    aria-current={conversation.isActive ? "page" : undefined}
                    className={rowClassName}
                  >
                    {rowContent}
                  </Link>
                )}
                <div className="peer absolute right-1 opacity-100 transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:focus-within:opacity-100">
                  <IconButton
                    icon={Trash2}
                    size="sm"
                    variant="ghost"
                    label={`Delete ${conversation.title}`}
                    onClick={() => {
                      chatsSection.onDeleteConversation({
                        id: conversation.id,
                        title: conversation.title,
                      });
                    }}
                  />
                </div>
                {conversation.activityState ? (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-7 flex size-6 items-center justify-center transition-opacity pointer-fine:right-1 pointer-fine:group-hover:opacity-0 pointer-fine:peer-focus-within:opacity-0"
                  >
                    <ConversationActivityIndicator
                      state={conversation.activityState}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
      </ul>
    );
  };

  const renderReportsList = () => {
    if (!reportsSection || reportsSection.reports.length === 0) {
      return null;
    }

    return (
      <ul className="ph-no-capture flex flex-col gap-0.5">
        {reportsSection.reports.map((report) => (
          <li key={report.id}>
            <Link
              href={report.href}
              onClick={onNavigate}
              aria-current={report.isActive ? "page" : undefined}
              className={NAV_ROW_CLASS}
            >
              <span className="min-w-0 flex-1 truncate" title={report.title}>
                {report.title}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  };

  const renderNewChatAction = () => {
    if (!chatsSection || chatsSection.isAiFeaturesOff) {
      return null;
    }

    return (
      <Tooltip label="New chat" hoverableContent={false}>
        {({ getTriggerProps }) =>
          chatsSection.onSelectNewChat ? (
            <IconButton
              {...getTriggerProps()}
              icon={Plus}
              size="sm"
              variant="ghost"
              label="New chat"
              onClick={() => {
                chatsSection.onSelectNewChat?.();
                onNavigate?.();
              }}
            />
          ) : (
            <Link
              {...getTriggerProps()}
              href={chatsSection.newChatHref}
              onClick={onNavigate}
              aria-label="New chat"
              className="hover:bg-accent hover:text-accent-foreground focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10 inline-flex size-6 items-center justify-center rounded-sm transition-colors focus-visible:ring-3 focus-visible:inset-ring focus-visible:outline-hidden"
            >
              <Plus size="base" color="default" aria-hidden />
            </Link>
          )
        }
      </Tooltip>
    );
  };

  const showReportsSection =
    reportsSection !== null &&
    !reportsSection.isLoading &&
    reportsSection.reports.length > 0;
  const showAutomationsSection = automationsSection !== null;
  const hasBottomSections = showReportsSection || showAutomationsSection;

  return (
    <nav
      aria-label="Halo navigation"
      className="bg-sidebar text-sidebar-foreground flex h-full min-h-0 w-full flex-col px-2 py-2"
    >
      {chatsSection !== null ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-7 shrink-0 items-center justify-between gap-2 pr-1 pb-1 pl-2">
            <span className={SECTION_HEADING_CLASS}>Recent chats</span>
            {renderNewChatAction()}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto pb-2">
            {renderChatsList()}

            {canShowMoreChats ? (
              <div className="flex h-8 items-center px-2">
                <button
                  type="button"
                  onClick={showMoreChats}
                  className="text-muted-foreground hover:text-sidebar-foreground focus-visible:ring-sidebar-ring cursor-pointer rounded-sm text-sm outline-hidden hover:underline focus-visible:ring-2"
                >
                  Show more
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="flex-1" aria-hidden="true" />
      )}

      {hasBottomSections ? (
        <div className="flex shrink-0 flex-col gap-2 pt-2">
          {showReportsSection ? (
            <div className="flex flex-col">
              <div className="flex items-center justify-between gap-2 px-2 pb-0.5">
                <span className={SECTION_HEADING_CLASS}>Reports</span>
                <FeatureReleaseStatus status="internal" />
              </div>

              {renderReportsList()}

              <div className="flex items-center px-2">
                <Link
                  href={reportsSection.viewAllHref}
                  onClick={onNavigate}
                  aria-current={
                    reportsSection.isViewAllActive ? "page" : undefined
                  }
                  title="View all reports"
                  className="text-muted-foreground hover:text-sidebar-foreground aria-[current=page]:text-sidebar-foreground focus-visible:ring-sidebar-ring truncate rounded-sm text-xs outline-hidden transition-colors hover:underline focus-visible:ring-2 aria-[current=page]:underline"
                >
                  View all reports
                </Link>
              </div>
            </div>
          ) : null}

          {showReportsSection && showAutomationsSection ? (
            <hr className="border-border mx-2" />
          ) : null}

          {showAutomationsSection ? (
            <Link
              href={automationsSection.href}
              onClick={onNavigate}
              aria-current={automationsSection.isActive ? "page" : undefined}
              className={`${NAV_ROW_CLASS} justify-between`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Clock size="base" aria-hidden />
                <span className="truncate" title="Automations">
                  Automations
                </span>
              </span>
              <FeatureReleaseStatus status="internal" />
            </Link>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}
