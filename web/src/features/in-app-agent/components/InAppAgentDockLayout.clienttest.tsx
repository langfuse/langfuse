import { fireEvent, render, screen } from "@testing-library/react";

import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { usePageArea } from "@/src/context/PageAreaContext/PageAreaContext";
import { InAppAgentDockLayout } from "./InAppAgentDockLayout";

const mocks = vi.hoisted(() => ({
  open: false,
  layoutMode: "dock-right" as "dock-right" | "full",
  pathname: "/project/[projectId]/traces",
  projectId: "proj-1",
  selectedConversationId: undefined as string | undefined,
  setOpen: vi.fn(),
  setLayoutMode: vi.fn(),
  capture: vi.fn(),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({
    pathname: mocks.pathname,
    basePath: "",
    query: { projectId: mocks.projectId },
    events: {
      on: vi.fn(),
      off: vi.fn(),
    },
  }),
}));

vi.mock("@/src/features/in-app-agent/components/InAppAiAgentProvider", () => ({
  useInAppAiAgent: () => ({
    deleteConversation: vi.fn(),
    layoutMode: mocks.layoutMode,
    open: mocks.open,
    selectedConversationId: mocks.selectedConversationId,
    setLayoutMode: mocks.setLayoutMode,
    setOpen: mocks.setOpen,
  }),
  useIsInAppAgentLauncherVisible: () => true,
}));

vi.mock("@/src/components/layouts/breadcrumb", () => ({
  default: () => <div data-testid="halo-full-page-breadcrumb">llm-app</div>,
}));

vi.mock(
  "@/src/features/in-app-agent/components/HaloWorkspace/ConnectedHaloFullPageSecondaryNav",
  () => ({
    ConnectedHaloFullPageSecondaryNav: () => (
      <nav data-testid="halo-full-page-nav" />
    ),
  }),
);

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => mocks.capture,
}));

vi.mock(
  "@/src/features/in-app-agent/components/ControlledInAppAgentWindow",
  () => ({
    ControlledInAppAgentWindow: (props: {
      isExpanded: boolean;
      onExpandedChange: (isExpanded: boolean) => void;
    }) => (
      <div data-testid="window">
        <button
          type="button"
          onClick={() => {
            props.onExpandedChange(!props.isExpanded);
          }}
        >
          {props.isExpanded ? "Dock to side" : "Open full page"}
        </button>
        <textarea data-testid="composer" />
      </div>
    ),
  }),
);

// The visual viewport is how a phone reports the on-screen keyboard: it shrinks
// while the layout viewport (`innerHeight`) does not. jsdom implements neither
// side, so the test owns both.
function stubVisualViewport(layoutHeight: number) {
  const viewport = Object.assign(new EventTarget(), {
    height: layoutHeight,
    offsetTop: 0,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    writable: true,
    value: layoutHeight,
  });
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    writable: true,
    value: viewport,
  });

  return function resizeTo(height: number, offsetTop = 0) {
    viewport.height = height;
    viewport.offsetTop = offsetTop;
    viewport.dispatchEvent(new Event("resize"));
  };
}

function stubHandheld() {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("pointer: coarse"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

/** A page overlay: reports the page area the layout gives it. */
function PageAreaProbe() {
  const { rightInsetPx, isHidden } = usePageArea();
  return (
    <output data-testid="page-area">
      {rightInsetPx}px {isHidden ? "hidden" : "shown"}
    </output>
  );
}

// A new element per call, so a rerender reads the mocked state again.
const layout = () => (
  <InAppAgentDockLayout>
    <PageAreaProbe />
  </InAppAgentDockLayout>
);

describe("InAppAgentDockLayout", () => {
  beforeEach(() => {
    mocks.open = false;
    mocks.layoutMode = "dock-right";
    mocks.pathname = "/project/[projectId]/traces";
    mocks.projectId = "proj-1";
    mocks.selectedConversationId = undefined;
    mocks.setOpen.mockReset();
    mocks.setLayoutMode.mockReset();
    mocks.capture.mockReset();
    window.localStorage.clear();
    window.history.replaceState(null, "", "/project/proj-1/traces?tab=all");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // jsdom has no visual viewport, so leaving a stubbed one behind would hand
    // the next test a phone it never asked for.
    Reflect.deleteProperty(window, "visualViewport");
    Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
  });

  it("docks beside the page on desktop and gives page overlays the area left of it", () => {
    // jsdom lays nothing out, so the test owns the docked frame's width.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    const pageArea = () => screen.getByTestId("page-area").textContent;
    const { rerender } = render(layout(), { wrapper: LayerProvider });
    expect(screen.queryByTestId("window")).toBeNull();
    expect(pageArea()).toBe("0px shown");

    mocks.open = true;
    rerender(layout());
    // Inline with the page, not a drawer over it.
    expect(screen.getByTestId("window").closest("aside")).not.toBeNull();
    expect(document.querySelector("#in-app-agent-drawer")).toBeNull();
    expect(pageArea()).toBe("400px shown");

    fireEvent.click(screen.getByRole("button", { name: "Open full page" }));
    expect(mocks.setLayoutMode).toHaveBeenCalledWith("full");
    expect(mocks.capture).toHaveBeenCalledWith("in_app_agent:layout_changed", {
      layoutMode: "full",
    });

    // Full page leaves no dock for an overlay to stop at; it hides with the
    // page instead and shows the Halo secondary nav.
    mocks.layoutMode = "full";
    rerender(layout());
    expect(
      screen.getByRole("button", { name: "Dock to side" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("app-shell-chrome-row")).toBeInTheDocument();
    expect(screen.getByTestId("halo-full-page-breadcrumb")).toBeInTheDocument();
    expect(screen.getByTestId("halo-full-page-nav")).toBeInTheDocument();
    expect(pageArea()).toBe("0px hidden");

    mocks.layoutMode = "dock-right";
    rerender(layout());
    expect(pageArea()).toBe("400px shown");
  });

  it("widens the docked window from its left edge, up to the page's share, and keeps the width", () => {
    // jsdom lays nothing out and has no pointer capture.
    HTMLElement.prototype.setPointerCapture = vi.fn();
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1400);
    mocks.open = true;
    const { unmount } = render(layout(), { wrapper: LayerProvider });
    const dock = () => screen.getByTestId("window").closest("aside");
    const handle = screen.getByRole("separator", { name: "Resize Halo" });

    fireEvent.pointerDown(handle, { button: 0, clientX: 1000, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 840, pointerId: 1 });
    expect(dock()).toHaveStyle({ width: "560px" });

    // The page keeps 360px of the 1400px row.
    fireEvent.pointerMove(handle, { clientX: 0, pointerId: 1 });
    expect(dock()).toHaveStyle({ width: "1040px" });

    fireEvent.pointerMove(handle, { clientX: 840, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 840, pointerId: 1 });
    expect(mocks.capture).toHaveBeenCalledWith("in_app_agent:dock_resized", {
      widthPx: 560,
    });

    unmount();
    render(layout(), { wrapper: LayerProvider });
    expect(dock()).toHaveStyle({ width: "560px" });
  });

  it("renders a full-screen drawer instead of the inline window on a handheld", async () => {
    // A landscape phone: too wide for the `md` width clause, so only the
    // coarse-pointer clause can match. Pins that the host asks the handheld
    // predicate, not the width-only one that sent a rotated phone back to the
    // desktop window.
    stubHandheld();
    mocks.open = true;

    const { rerender, unmount } = render(<InAppAgentDockLayout />, {
      wrapper: LayerProvider,
    });

    // No dock on touch, and the drawer is the modal that scroll-locks the page
    // behind it.
    expect(screen.queryByTestId("window")?.closest("aside")).toBeNull();
    expect(document.querySelector("#in-app-agent-drawer")).not.toBeNull();

    // Closing drives the drawer's own `open` prop rather than unmounting the
    // tree from under it, so Vaul can animate itself out.
    mocks.open = false;
    rerender(<InAppAgentDockLayout />);
    expect(document.querySelector("#in-app-agent-drawer")).toHaveAttribute(
      "data-state",
      "closed",
    );

    unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("re-anchors the handheld drawer to the visible viewport on every keyboard cycle", async () => {
    stubHandheld();
    // A phone with a 669px viewport and a 290px keyboard, as reported.
    const resizeViewportTo = stubVisualViewport(669);
    mocks.open = true;

    const { unmount } = render(<InAppAgentDockLayout />, {
      wrapper: LayerProvider,
    });
    const drawer = document.querySelector<HTMLElement>("#in-app-agent-drawer");
    const composer = screen.getByTestId("composer");

    // Repeated cycles are the point: the reported symptom needed "a couple of
    // times", which is a flag falling out of phase rather than one bad
    // measurement. iOS also reports the closing keyboard in more than one step
    // and blurs the field on the way out.
    for (const closingSteps of [[669], [520, 669], [669]]) {
      composer.focus();
      resizeViewportTo(669 - 290);
      // Above the keyboard, and the anchors — never an inline height — own it.
      expect(drawer?.style.bottom).toBe("290px");
      expect(drawer?.style.height).toBe("");

      composer.blur();
      for (const height of closingSteps) {
        resizeViewportTo(height);
      }
      expect(drawer?.style.bottom).toBe("0px");
      expect(drawer?.style.height).toBe("");
    }

    // Safari can also scroll the visual viewport instead of shrinking it; the
    // drawer follows the visible band rather than the layout viewport.
    composer.focus();
    resizeViewportTo(669 - 290, 290);
    expect(drawer?.style.bottom).toBe("0px");
    expect(drawer?.style.top).toBe("max(var(--banner-offset), 290px)");

    unmount();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("suppresses the docked overlay on Halo chat routes while allowing it on Reports and Automations", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    mocks.open = true;

    const haloChatPathnames = [
      "/project/[projectId]/halo",
      "/project/[projectId]/halo/chats/[conversationId]",
    ] as const;

    const overlayAllowedPathnames = [
      "/project/[projectId]/reports",
      "/project/[projectId]/reports/[reportId]/[[...documentPath]]",
      "/project/[projectId]/halo/automations",
      "/project/[projectId]/traces",
    ] as const;

    mocks.pathname = haloChatPathnames[0];
    const { rerender } = render(layout(), { wrapper: LayerProvider });

    for (const pathname of haloChatPathnames) {
      mocks.pathname = pathname;
      rerender(layout());
      expect(screen.queryByTestId("window")).toBeNull();
      expect(screen.getByTestId("page-area").textContent).toBe("0px shown");
    }

    for (const pathname of overlayAllowedPathnames) {
      mocks.pathname = pathname;
      rerender(layout());
      expect(screen.getByTestId("window").closest("aside")).not.toBeNull();
      expect(screen.getByTestId("page-area").textContent).toBe("400px shown");
    }
  });
});
