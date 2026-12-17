import { fireEvent, render, screen } from "@testing-library/react";

import { HaloSecondaryNav } from "./HaloSecondaryNav";

const conversations = Array.from({ length: 12 }, (_, index) => ({
  id: `conversation-${index}`,
  title: `Chat ${index + 1}`,
  href: `/project/proj-1/halo/chats/conversation-${index}`,
  isActive: false,
}));

describe("HaloSecondaryNav", () => {
  it("lists ten recent chats until the rest is asked for", () => {
    render(
      <HaloSecondaryNav
        chatsSection={{
          newChatHref: "/project/proj-1/halo",
          isAiFeaturesOff: false,
          isLoading: false,
          conversations,
          hasMore: false,
          isLoadingMore: false,
          onLoadMore: vi.fn(),
          onDeleteConversation: vi.fn(),
          onEnableAiFeatures: vi.fn(),
          onSelectNewChat: vi.fn(),
          onSelectConversation: vi.fn(),
        }}
        reportsSection={null}
        automationsSection={null}
      />,
    );

    expect(screen.getAllByRole("listitem")).toHaveLength(10);

    fireEvent.click(screen.getByRole("button", { name: "Show more" }));

    expect(screen.getAllByRole("listitem")).toHaveLength(12);
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("reveals the active chat when it sits past the initial ten rows", () => {
    render(
      <HaloSecondaryNav
        chatsSection={{
          newChatHref: "/project/proj-1/halo",
          isAiFeaturesOff: false,
          isLoading: false,
          conversations: conversations.map((conversation, index) => ({
            ...conversation,
            isActive: index === 11,
          })),
          hasMore: false,
          isLoadingMore: false,
          onLoadMore: vi.fn(),
          onDeleteConversation: vi.fn(),
          onEnableAiFeatures: vi.fn(),
          onSelectNewChat: vi.fn(),
          onSelectConversation: vi.fn(),
        }}
        reportsSection={null}
        automationsSection={null}
      />,
    );

    expect(screen.getByRole("button", { name: "Chat 12" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });
});
