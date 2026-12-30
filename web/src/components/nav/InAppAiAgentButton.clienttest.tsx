import { fireEvent, render, screen } from "@testing-library/react";

import { InAppAiAgentButton } from "./InAppAiAgentButton";

const mocks = vi.hoisted(() => ({
  pathname: "/project/[projectId]/traces",
  open: false,
  attentionCount: 0,
  setOpen: vi.fn(),
  openAssistant: vi.fn().mockReturnValue(true),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({
    pathname: mocks.pathname,
  }),
}));

vi.mock("@/src/features/in-app-agent/components/InAppAiAgentProvider", () => ({
  useInAppAiAgent: () => ({
    open: mocks.open,
    attentionCount: mocks.attentionCount,
    setOpen: mocks.setOpen,
    openAssistant: mocks.openAssistant,
  }),
}));

describe("InAppAiAgentButton", () => {
  beforeEach(() => {
    mocks.pathname = "/project/[projectId]/traces";
    mocks.open = false;
    mocks.attentionCount = 0;
    mocks.setOpen.mockReset();
    mocks.openAssistant.mockReset().mockReturnValue(true);
  });

  it("toggles the assistant with Cmd/Ctrl+I and leaves other shortcuts alone", () => {
    const { rerender } = render(<InAppAiAgentButton />);

    for (const modifiers of [
      {},
      { metaKey: true, altKey: true },
      { ctrlKey: true, shiftKey: true },
      { metaKey: true, repeat: true },
    ]) {
      const nonShortcut = new KeyboardEvent("keydown", {
        key: "i",
        bubbles: true,
        cancelable: true,
        ...modifiers,
      });
      fireEvent(document, nonShortcut);

      expect(nonShortcut.defaultPrevented).toBe(false);
    }

    expect(mocks.openAssistant).not.toHaveBeenCalled();
    expect(mocks.setOpen).not.toHaveBeenCalled();

    const openShortcut = new KeyboardEvent("keydown", {
      key: "i",
      bubbles: true,
      cancelable: true,
      metaKey: true,
    });
    fireEvent(document, openShortcut);

    expect(openShortcut.defaultPrevented).toBe(true);
    expect(mocks.openAssistant).toHaveBeenCalledWith("keyboard_shortcut");
    expect(mocks.setOpen).not.toHaveBeenCalled();

    mocks.open = true;
    rerender(<InAppAiAgentButton />);

    const closeShortcut = new KeyboardEvent("keydown", {
      key: "i",
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    fireEvent(document, closeShortcut);

    expect(closeShortcut.defaultPrevented).toBe(true);
    expect(mocks.openAssistant).toHaveBeenCalledTimes(1);
    expect(mocks.setOpen).toHaveBeenCalledWith(false);
  });

  it("no-ops without throwing when event.key is undefined", () => {
    render(<InAppAiAgentButton />);

    // Synthetic / autofill keydown events can arrive without a `key`
    // (undefined); jsdom otherwise defaults it to "". The handler must not
    // call `.toLowerCase()` on undefined. dispatchEvent does not rethrow a
    // listener exception — it reports it as a global error event — so assert
    // on that as well as the direct throw.
    const onError = vi.fn();
    window.addEventListener("error", onError);

    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      metaKey: true,
    });
    Object.defineProperty(event, "key", {
      value: undefined,
      configurable: true,
    });

    expect(() => fireEvent(document, event)).not.toThrow();

    window.removeEventListener("error", onError);

    expect(onError).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
    expect(mocks.openAssistant).not.toHaveBeenCalled();
    expect(mocks.setOpen).not.toHaveBeenCalled();
  });

  it("starts a new chat on Halo chat routes and toggles the sidebar on Reports and Automations", () => {
    mocks.pathname = "/project/[projectId]/halo/chats/[conversationId]";
    mocks.open = true;

    const { rerender } = render(<InAppAiAgentButton />);

    const newChatButton = screen.getByRole("button", { name: "New Halo chat" });
    fireEvent.click(newChatButton);

    expect(mocks.openAssistant).toHaveBeenCalledWith("top_nav");
    expect(mocks.setOpen).not.toHaveBeenCalled();

    mocks.openAssistant.mockClear();
    mocks.pathname = "/project/[projectId]/reports";
    mocks.open = false;
    rerender(<InAppAiAgentButton />);

    fireEvent.click(screen.getByRole("button", { name: "Open Halo" }));
    expect(mocks.openAssistant).toHaveBeenCalledWith("top_nav");

    mocks.pathname = "/project/[projectId]/halo/automations";
    mocks.open = true;
    rerender(<InAppAiAgentButton />);

    fireEvent.click(screen.getByRole("button", { name: "Close Halo" }));
    expect(mocks.setOpen).toHaveBeenCalledWith(false);
  });
});
