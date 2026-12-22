import { render, screen } from "@testing-library/react";
import type { Mock } from "vitest";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";

import { PublishableResourceAccessDenied } from "@/src/components/PublishableResourceAccessDenied";

vi.mock("next-auth/react", () => ({
  useSession: vi.fn(),
}));

vi.mock("next/router", () => ({
  useRouter: vi.fn(),
}));

const message = "You do not have access to this trace.";

function mockSession(status: "loading" | "authenticated" | "unauthenticated") {
  (useSession as Mock).mockReturnValue({
    status,
    data: status === "authenticated" ? { user: { email: "a@b.c" } } : null,
    update: vi.fn(),
  });
}

function mockRouter(isReady: boolean) {
  const replace = vi.fn();
  (useRouter as Mock).mockReturnValue({
    isReady,
    asPath: "/project/p1/traces/t1",
    pathname: "/project/[projectId]/traces/[traceId]",
    query: {},
    replace,
    push: vi.fn(),
  });
  return replace;
}

describe("PublishableResourceAccessDenied", () => {
  it("shows a loading state and does not redirect while the session is settling", () => {
    mockSession("loading");
    const replace = mockRouter(true);

    render(<PublishableResourceAccessDenied message={message} />);

    expect(
      screen.getByRole("heading", { name: "Loading ..." }),
    ).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("waits for the router before redirecting a signed-out visitor", () => {
    mockSession("unauthenticated");
    const replace = mockRouter(false);

    render(<PublishableResourceAccessDenied message={message} />);

    expect(
      screen.getByRole("heading", { name: "Redirecting ..." }),
    ).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("replaces the current history entry with sign-in once the router is ready", () => {
    mockSession("unauthenticated");
    const replace = mockRouter(true);

    render(<PublishableResourceAccessDenied message={message} />);

    expect(
      screen.getByRole("heading", { name: "Redirecting ..." }),
    ).toBeInTheDocument();
    expect(replace).toHaveBeenCalledWith(
      `/auth/sign-in?targetPath=${encodeURIComponent("/project/p1/traces/t1")}`,
    );
  });

  it("shows the access-denied page with account switching for a signed-in visitor", () => {
    mockSession("authenticated");
    const replace = mockRouter(true);

    render(<PublishableResourceAccessDenied message={message} />);

    expect(
      screen.getByRole("heading", { name: "Access denied" }),
    ).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Switch account" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to Home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(replace).not.toHaveBeenCalled();
  });
});
