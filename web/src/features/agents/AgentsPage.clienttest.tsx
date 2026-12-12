import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  router: { isReady: false, query: {} as { projectId?: string } },
  session: { status: "authenticated", data: null },
}));
vi.mock("next/router", () => ({ useRouter: () => state.router }));
vi.mock("next-auth/react", () => ({ useSession: () => state.session }));
vi.mock("./hooks/useCanViewAgents", () => ({ useCanViewAgents: () => false }));
vi.mock("@/src/components/layouts/Page", () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <main>{children}</main>
  ),
}));

import AgentsPage from "./AgentsPage";

const snapshotKey = "langfuse:agent-names:v1";
afterEach(() => {
  cleanup();
  localStorage.clear();
  state.router = { isReady: false, query: {} };
  state.session.status = "authenticated";
});

it("retains warm names until project access resolves, then clears denied or signed-out access", () => {
  localStorage.setItem(snapshotKey, "previously authorized names");
  const page = render(<AgentsPage />);
  expect(localStorage.getItem(snapshotKey)).toBe("previously authorized names");
  expect(screen.getByRole("status").textContent).toBe(
    "Checking project access…",
  );

  state.router = { isReady: true, query: { projectId: "denied-project" } };
  page.rerender(<AgentsPage />);
  expect(screen.getByRole("status").textContent).toContain("Agents requires");
  expect(localStorage.getItem(snapshotKey)).toBeNull();

  localStorage.setItem(snapshotKey, "previously authorized names");
  state.router = { isReady: false, query: {} };
  state.session.status = "unauthenticated";
  page.rerender(<AgentsPage />);
  expect(localStorage.getItem(snapshotKey)).toBeNull();
});
