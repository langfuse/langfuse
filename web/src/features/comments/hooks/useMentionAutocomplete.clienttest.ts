import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useMentionAutocomplete } from "./useMentionAutocomplete";

vi.mock("@/src/hooks/useUserSearch", () => ({
  useUserSearch: () => ({
    searchQuery: "",
    setSearchQuery: vi.fn(),
    searchResults: [{ id: "alex" }, { id: "jordan" }],
    isLoading: false,
  }),
}));

it("starts a new empty mention at the first suggestion", () => {
  const { result } = renderHook(() =>
    useMentionAutocomplete({ projectId: "project", enabled: true }),
  );
  const selectedUser = () => result.current.users[result.current.selectedIndex];

  act(() => result.current.updateQuery("@", 1));
  act(() => result.current.setSelectedIndex(1));
  expect(selectedUser()?.id).toBe("jordan");
  act(() => result.current.closeDropdown());

  const draft = "@[Jordan Lee](user:jordan) @";
  act(() => result.current.updateQuery(draft, draft.length));
  expect(result.current.showDropdown).toBe(true);
  expect(selectedUser()?.id).toBe("alex");
});
