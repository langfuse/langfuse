import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PagedSettingsContainer } from "./PagedSettingsContainer";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";

const push = vi.fn();
vi.mock("next/router", () => ({
  useRouter: () => ({
    asPath: "/organization/org_1/settings/audit-log-export",
    push,
  }),
}));

const pages = [
  { title: "General", slug: "index", content: <p>General content</p> },
  { title: "Audit Logs", slug: "audit-logs", content: <p>Audit logs</p> },
  {
    title: "Scheduled audit log export",
    slug: "audit-log-export",
    hideInNav: true,
    parentSlug: "audit-logs",
    content: <p>Export settings</p>,
  },
];

describe("PagedSettingsContainer mobile nav", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
  });

  beforeEach(() => push.mockClear());

  it("opens the parent page when it is picked while its hidden page is open", () => {
    render(
      <PagedSettingsContainer pages={pages} activeSlug="audit-log-export" />,
      {
        wrapper: LayerProvider,
      },
    );

    const trigger = screen.getByRole("combobox");
    expect(trigger).toHaveTextContent("Scheduled audit log export");

    fireEvent.click(trigger);
    fireEvent.click(
      within(screen.getByRole("listbox")).getByRole("option", {
        name: "Audit Logs",
      }),
    );

    expect(push).toHaveBeenCalledWith(
      "/organization/org_1/settings/audit-logs",
    );
  });
});
