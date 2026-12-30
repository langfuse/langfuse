import { fireEvent, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  AppShellSidebarProvider,
  useAppShellSidebar,
} from "@/src/features/app-shell/contexts/AppShellSidebarProvider";
import { useSidebarShortcuts } from "./useSidebarShortcuts";

vi.mock("next/router", () => ({
  useRouter: () => ({ events: { on: vi.fn(), off: vi.fn() } }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("toggles the sidebar once per press when the shortcut key repeats", () => {
  vi.stubGlobal("localStorage", null);
  vi.stubGlobal("matchMedia", () =>
    Object.assign(new EventTarget(), { matches: false }),
  );
  const { result } = renderHook(
    () => {
      useSidebarShortcuts("desktop");
      return useAppShellSidebar((state) => state.isExpanded);
    },
    { wrapper: AppShellSidebarProvider },
  );

  const shortcut = { key: "b", ctrlKey: true };
  fireEvent.keyDown(window, shortcut);
  expect(result.current).toBe(false);

  expect(fireEvent.keyDown(window, { ...shortcut, repeat: true })).toBe(false);
  expect(result.current).toBe(false);

  fireEvent.keyUp(window, shortcut);
  fireEvent.keyDown(window, shortcut);
  expect(result.current).toBe(true);
});
