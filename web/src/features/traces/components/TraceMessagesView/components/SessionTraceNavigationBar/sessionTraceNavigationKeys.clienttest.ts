import { describe, expect, it } from "vitest";
import { sessionTraceKeyAction } from "./sessionTraceNavigationKeys";

const root = () => document.createElement("div");

function press(
  key: string,
  extra: Partial<{
    shiftKey: boolean;
    metaKey: boolean;
    target: EventTarget | null;
    defaultPrevented: boolean;
  }> = {},
) {
  return sessionTraceKeyAction(
    {
      key,
      shiftKey: extra.shiftKey ?? false,
      metaKey: extra.metaKey ?? false,
      ctrlKey: false,
      altKey: false,
      defaultPrevented: extra.defaultPrevented ?? false,
      target: extra.target ?? document.body,
    },
    {
      root: root(),
      hasPrevious: true,
      hasNext: true,
      annotationQueuePage: false,
    },
  );
}

describe("sessionTraceKeyAction", () => {
  it("maps plain arrows and the shift chords, and ignores modified arrows", () => {
    expect(press("ArrowLeft")).toBe("previous");
    expect(press("ArrowRight")).toBe("next");
    expect(press("k", { shiftKey: true })).toBe("previous");
    expect(press("ArrowLeft", { shiftKey: true })).toBeNull();
    expect(press("ArrowLeft", { metaKey: true })).toBeNull();
    expect(press("ArrowLeft", { defaultPrevented: true })).toBeNull();
  });

  it("leaves arrow keys to a focused control that uses them", () => {
    const tab = document.createElement("div");
    tab.setAttribute("role", "tab");
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.tabIndex = 0;
    const grid = document.createElement("div");
    grid.setAttribute("role", "grid");
    const cell = document.createElement("div");
    cell.tabIndex = 0;
    grid.append(cell);
    const input = document.createElement("input");

    expect(press("ArrowRight", { target: tab })).toBeNull();
    expect(press("ArrowLeft", { target: cell })).toBeNull();
    expect(press("ArrowLeft", { target: slider })).toBeNull();
    expect(press("ArrowLeft", { target: input })).toBeNull();
    expect(press("k", { shiftKey: true, target: input })).toBeNull();
    expect(press("ArrowLeft", { target: document.body })).toBe("previous");
  });

  it("yields plain arrows on an annotation queue page", () => {
    const action = sessionTraceKeyAction(
      {
        key: "ArrowRight",
        shiftKey: false,
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        defaultPrevented: false,
        target: document.body,
      },
      {
        root: root(),
        hasPrevious: true,
        hasNext: true,
        annotationQueuePage: true,
      },
    );
    expect(action).toBeNull();
  });
});
