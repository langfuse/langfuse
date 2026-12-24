// @vitest-environment node

import { signOutCleanly } from "@/src/features/auth/lib/signOut";

const { signOutMock, clearMock, sessionStorageClear } = vi.hoisted(() => ({
  signOutMock: vi.fn(async () => undefined),
  clearMock: vi.fn(),
  sessionStorageClear: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  signOut: signOutMock,
}));

vi.mock("posthog-js", () => ({
  default: { reset: vi.fn() },
}));

vi.mock("@/src/env.mjs", () => ({ env: {} }));

vi.mock("@/src/utils/sentryV4BetaTag", () => ({
  clearV4BetaEnabledSentryTag: clearMock,
}));

describe("signOutCleanly", () => {
  beforeEach(() => {
    signOutMock.mockClear();
    clearMock.mockClear();
    sessionStorageClear.mockClear();
    vi.stubGlobal("sessionStorage", { clear: sessionStorageClear });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears the v4 pageload cache before NextAuth redirects", async () => {
    await signOutCleanly();

    expect(clearMock).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(clearMock.mock.invocationCallOrder[0]).toBeLessThan(
      signOutMock.mock.invocationCallOrder[0],
    );
  });

  it("preserves a safe targetPath on the sign-in callback URL and drops unsafe ones", async () => {
    await signOutCleanly({
      targetPath: "/organization/org-1/ai-gateway/api-keys",
    });

    expect(signOutMock).toHaveBeenLastCalledWith({
      callbackUrl:
        "/auth/sign-in?targetPath=%2Forganization%2Forg-1%2Fai-gateway%2Fapi-keys",
    });

    await signOutCleanly({ targetPath: "https://evil.example/phish" });

    expect(signOutMock).toHaveBeenLastCalledWith({
      callbackUrl: "/auth/sign-in",
    });
  });

  it("preserves an auth callbackPath with its query params and falls back for non-auth paths", async () => {
    await signOutCleanly({
      callbackPath:
        "/auth/sign-up?targetPath=%2Forganization%2Forg-1&email=invited%40example.com",
    });

    expect(signOutMock).toHaveBeenLastCalledWith({
      callbackUrl:
        "/auth/sign-up?targetPath=%2Forganization%2Forg-1&email=invited%40example.com",
    });

    await signOutCleanly({ callbackPath: "/organization/org-1" });

    expect(signOutMock).toHaveBeenLastCalledWith({
      callbackUrl: "/auth/sign-in",
    });
  });
});
