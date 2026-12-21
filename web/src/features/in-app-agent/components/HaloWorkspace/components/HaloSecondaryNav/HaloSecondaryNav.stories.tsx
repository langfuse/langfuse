import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../../../../.storybook/preview";
import { HaloSecondaryNav } from "./HaloSecondaryNav";

const conversations = Array.from({ length: 12 }, (_, index) => ({
  id: `conversation-${index}`,
  title: `Chat ${index + 1}`,
  href: `/project/proj-1/halo/chats/conversation-${index}`,
  isActive: index === 0,
}));

const sampleReports = [
  {
    id: "report-1",
    title: "Weekly latency summary",
    href: "/project/proj-1/reports/report-1",
    isActive: false,
  },
  {
    id: "report-2",
    title: "Prompt regression review",
    href: "/project/proj-1/reports/report-2",
    isActive: false,
  },
];

const createChatsSection = (
  overrides?: Partial<
    NonNullable<Parameters<typeof HaloSecondaryNav>[0]["chatsSection"]>
  >,
) => ({
  newChatHref: "/project/proj-1/halo",
  isAiFeaturesOff: false,
  isLoading: false,
  conversations,
  hasMore: false,
  isLoadingMore: false,
  onLoadMore: fn(),
  onDeleteConversation: fn(),
  onEnableAiFeatures: fn(),
  onSelectNewChat: fn(),
  onSelectConversation: fn(),
  ...overrides,
});

const automationsSection = {
  href: "/project/proj-1/halo/automations",
  isActive: false,
};

const meta = preview.meta({
  component: HaloSecondaryNav,
});

export default meta;

export const Default = meta.story({
  args: {
    chatsSection: createChatsSection(),
    reportsSection: {
      reports: sampleReports,
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: false,
    },
    automationsSection,
  },
});

export const ReportsOnly = meta.story({
  args: {
    chatsSection: null,
    reportsSection: {
      reports: sampleReports,
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: false,
    },
    automationsSection: null,
  },
});

export const AiFeaturesOff = meta.story({
  args: {
    chatsSection: createChatsSection({
      isAiFeaturesOff: true,
      conversations: [],
    }),
    reportsSection: null,
    automationsSection,
  },
});

export const ShowMoreChats = meta.story({
  name: "(Test) Lists ten recent chats until Show more is clicked",
  args: {
    chatsSection: createChatsSection({
      conversations: conversations.map((conversation) => ({
        ...conversation,
        isActive: false,
      })),
    }),
    reportsSection: null,
    automationsSection: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getAllByRole("listitem")).toHaveLength(10);

    await userEvent.click(canvas.getByRole("button", { name: "Show more" }));

    await expect(canvas.getAllByRole("listitem")).toHaveLength(12);
    await expect(
      canvas.queryByRole("button", { name: "Show more" }),
    ).toBeNull();
  },
});

export const ActiveChatBeyondTen = meta.story({
  name: "(Test) Reveals the active chat when it sits past the initial ten rows",
  args: {
    chatsSection: createChatsSection({
      conversations: conversations.map((conversation, index) => ({
        ...conversation,
        isActive: index === 11,
      })),
    }),
    reportsSection: null,
    automationsSection: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(
      canvas.getByRole("button", { name: "Chat 12" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(
      canvas.queryByRole("button", { name: "Show more" }),
    ).toBeNull();
  },
});

export const EmptyReportsHidden = meta.story({
  name: "(Test) Hides Reports and divider when there are no reports",
  args: {
    chatsSection: null,
    reportsSection: {
      reports: [],
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: false,
    },
    automationsSection,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.queryByText("Reports")).toBeNull();
    await expect(
      canvas.queryByRole("link", { name: "View all reports" }),
    ).toBeNull();
    await expect(canvas.queryByRole("separator")).toBeNull();
    await expect(
      canvas.getByRole("link", { name: /Automations/ }),
    ).toBeInTheDocument();
  },
});

export const LoadingReportsHidden = meta.story({
  name: "(Test) Hides Reports and divider while loading",
  args: {
    chatsSection: null,
    reportsSection: {
      reports: [],
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: true,
    },
    automationsSection,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.queryByText("Reports")).toBeNull();
    await expect(
      canvas.queryByRole("link", { name: "View all reports" }),
    ).toBeNull();
    await expect(canvas.queryByRole("separator")).toBeNull();
    await expect(
      canvas.getByRole("link", { name: /Automations/ }),
    ).toBeInTheDocument();
  },
});

export const ReportsWithoutIconsAndDivider = meta.story({
  name: "(Test) Renders iconless report rows and shows divider with Automations",
  args: {
    chatsSection: null,
    reportsSection: {
      reports: sampleReports.slice(0, 1),
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: false,
    },
    automationsSection,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    const reportLink = canvas.getByRole("link", {
      name: "Weekly latency summary",
    });
    const viewAllLink = canvas.getByRole("link", { name: "View all reports" });

    await expect(canvas.getByText("Reports")).toBeInTheDocument();
    await expect(reportLink.querySelector("svg")).toBeNull();
    await expect(viewAllLink.querySelector("svg")).toBeNull();
    await expect(canvas.getByRole("separator")).toBeInTheDocument();
    await expect(
      canvas.getByRole("link", { name: /Automations/ }),
    ).toBeInTheDocument();
  },
});

export const ReportsWithoutAutomationsOmitsDivider = meta.story({
  name: "(Test) Omits divider when Reports is shown without Automations",
  args: {
    chatsSection: null,
    reportsSection: {
      reports: sampleReports.slice(0, 1),
      viewAllHref: "/project/proj-1/reports",
      isViewAllActive: false,
      isLoading: false,
    },
    automationsSection: null,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByText("Reports")).toBeInTheDocument();
    await expect(canvas.queryByRole("separator")).toBeNull();
  },
});
