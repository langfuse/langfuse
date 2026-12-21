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

  it("hides the Reports section and divider while loading or when there are no reports", () => {
    const { rerender } = render(
      <HaloSecondaryNav
        chatsSection={null}
        reportsSection={{
          reports: [],
          viewAllHref: "/project/proj-1/reports",
          isViewAllActive: false,
          isLoading: true,
        }}
        automationsSection={{
          href: "/project/proj-1/halo/automations",
          isActive: false,
        }}
      />,
    );

    expect(screen.queryByText("Reports")).toBeNull();
    expect(screen.queryByRole("link", { name: "View all reports" })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(
      screen.getByRole("link", { name: /Automations/ }),
    ).toBeInTheDocument();

    rerender(
      <HaloSecondaryNav
        chatsSection={null}
        reportsSection={{
          reports: [],
          viewAllHref: "/project/proj-1/reports",
          isViewAllActive: false,
          isLoading: false,
        }}
        automationsSection={{
          href: "/project/proj-1/halo/automations",
          isActive: false,
        }}
      />,
    );

    expect(screen.queryByText("Reports")).toBeNull();
    expect(screen.queryByRole("link", { name: "View all reports" })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("renders plain-text report rows, a subtle View all reports link, and a divider only when Automations is also visible", () => {
    const reportsSection = {
      reports: [
        {
          id: "report-1",
          title: "Weekly latency summary",
          href: "/project/proj-1/reports/report-1",
          isActive: false,
        },
      ],
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: false,
    };

    const { rerender } = render(
      <HaloSecondaryNav
        chatsSection={null}
        reportsSection={reportsSection}
        automationsSection={null}
      />,
    );

    const reportLink = screen.getByRole("link", {
      name: "Weekly latency summary",
    });
    const viewAllLink = screen.getByRole("link", { name: "View all reports" });

    expect(screen.getByText("Reports")).toBeInTheDocument();
    expect(reportLink.querySelector("svg")).toBeNull();
    expect(viewAllLink.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();

    rerender(
      <HaloSecondaryNav
        chatsSection={null}
        reportsSection={reportsSection}
        automationsSection={{
          href: "/project/proj-1/halo/automations",
          isActive: false,
        }}
      />,
    );

    expect(screen.getByRole("separator")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Automations/ }),
    ).toBeInTheDocument();
  });
});
