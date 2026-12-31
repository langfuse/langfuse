import { fireEvent, render, screen } from "@testing-library/react";
import { useEffect } from "react";
import { vi } from "vitest";
import {
  DetailPageListsProvider,
  useDetailPageLists,
} from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { DetailPageNav } from "@/src/features/navigate-detail-pages/DetailPageNav";

const { router } = vi.hoisted(() => ({
  router: {
    query: {} as Record<string, string | undefined>,
    asPath: "/project/p1/observations?peek=obs-a",
    push: vi.fn(),
  },
}));

vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ status: "unauthenticated", data: null }),
}));
vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

function SeedObservations() {
  const { setDetailPageList } = useDetailPageLists();
  useEffect(() => {
    setDetailPageList("observations", [{ id: "obs-a" }, { id: "obs-b" }]);
  }, [setDetailPageList]);
  return null;
}

it("keeps the next peeked observation on the same page", async () => {
  router.push.mockClear();
  render(
    <DetailPageListsProvider>
      <SeedObservations />
      <DetailPageNav
        currentId="obs-a"
        listKey="observations"
        path={(entry) => `/project/p1/observations?peek=${entry.id}`}
      />
    </DetailPageListsProvider>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "Navigate down" }));

  expect(router.push).toHaveBeenCalledWith(
    "/project/p1/observations?peek=obs-b",
    undefined,
    { shallow: true, scroll: false },
  );
});
