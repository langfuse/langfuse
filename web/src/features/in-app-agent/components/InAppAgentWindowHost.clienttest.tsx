import { fireEvent, render, screen } from "@testing-library/react";

import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { InAppAgentWindowHost } from "./InAppAgentWindowHost";

const mocks = vi.hoisted(() => ({
  open: false,
  layoutMode: "dock-right" as "dock-right" | "full",
  setOpen: vi.fn(),
  setLayoutMode: vi.fn(),
  capture: vi.fn(),
}));

vi.mock("@/src/features/in-app-agent/components/InAppAiAgentProvider", () => ({
  useInAppAiAgent: () => ({
    deleteConversation: vi.fn(),
    layoutMode: mocks.layoutMode,
    open: mocks.open,
    setLayoutMode: mocks.setLayoutMode,
    setOpen: mocks.setOpen,
  }),
  useIsInAppAgentLauncherVisible: () => true,
}));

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

describe("InAppAgentWindowHost", () => {
  beforeEach(() => {
    mocks.open = false;
    mocks.layoutMode = "dock-right";
    mocks.setOpen.mockReset();
    mocks.setLayoutMode.mockReset();
    mocks.capture.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    // jsdom has no visual viewport, so leaving a stubbed one behind would hand
    // the next test a phone it never asked for.
    Reflect.deleteProperty(window, "visualViewport");
  });

  it("docks beside the page on desktop and tells right-edge panels its width", () => {
    const dockWidth = () =>
      document.documentElement.style.getPropertyValue(
        "--in-app-agent-dock-width",
      );
    const { rerender } = render(<InAppAgentWindowHost />, {
      wrapper: LayerProvider,
    });
    expect(screen.queryByTestId("window")).toBeNull();
    expect(dockWidth()).toBe("");

    mocks.open = true;
    rerender(<InAppAgentWindowHost />);
    // Inline with the page, not a drawer over it.
    expect(screen.getByTestId("window").closest("aside")).not.toBeNull();
    expect(document.querySelector("#in-app-agent-drawer")).toBeNull();
    expect(dockWidth()).toBe("25rem");

    fireEvent.click(screen.getByRole("button", { name: "Open full page" }));
    expect(mocks.setLayoutMode).toHaveBeenCalledWith("full");
    expect(mocks.capture).toHaveBeenCalledWith("in_app_agent:layout_changed", {
      layoutMode: "full",
    });

    // Full page leaves no dock for a panel to stop at; the panel hides with
    // the page instead.
    mocks.layoutMode = "full";
    rerender(<InAppAgentWindowHost />);
    expect(
      screen.getByRole("button", { name: "Dock to side" }),
    ).toBeInTheDocument();
    expect(dockWidth()).toBe("");
    expect(document.documentElement).toHaveAttribute(
      "data-in-app-agent-full-page",
    );

    mocks.layoutMode = "dock-right";
    rerender(<InAppAgentWindowHost />);
    expect(document.documentElement).not.toHaveAttribute(
      "data-in-app-agent-full-page",
    );
  });

  it("renders a full-screen drawer instead of the inline window on a handheld", async () => {
    // A landscape phone: too wide for the `md` width clause, so only the
    // coarse-pointer clause can match. Pins that the host asks the handheld
    // predicate, not the width-only one that sent a rotated phone back to the
    // desktop window.
    stubHandheld();
    mocks.open = true;

    const { rerender, unmount } = render(<InAppAgentWindowHost />, {
      wrapper: LayerProvider,
    });

    // No dock on touch, and the drawer is the modal that scroll-locks the page
    // behind it.
    expect(screen.queryByTestId("window")?.closest("aside")).toBeNull();
    expect(document.querySelector("#in-app-agent-drawer")).not.toBeNull();

    // Closing drives the drawer's own `open` prop rather than unmounting the
    // tree from under it, so Vaul can animate itself out.
    mocks.open = false;
    rerender(<InAppAgentWindowHost />);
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

    const { unmount } = render(<InAppAgentWindowHost />, {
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
});
