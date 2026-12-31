import { fireEvent, render, screen } from "@testing-library/react";
import { DataTableAIFilters } from "./DataTableAIFilters";

const mocks = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    naturalLanguageFilters: {
      createCompletion: {
        useMutation: () => ({
          mutateAsync: mocks.mutateAsync,
          isPending: false,
        }),
      },
    },
  },
  reportNonTrpcError: vi.fn(),
}));

vi.mock("@/src/features/projects/hooks", () => ({
  useQueryProject: () => ({
    organization: { id: "org-id", aiFeaturesEnabled: true },
  }),
}));

vi.mock("@/src/hooks/useProjectIdFromURL", () => ({
  default: () => "project-id",
}));

describe("DataTableAIFilters", () => {
  it("does not submit on the Enter that confirms an IME composition", async () => {
    mocks.mutateAsync.mockResolvedValue({ filters: [] });
    render(<DataTableAIFilters onFiltersGenerated={vi.fn()} />);
    const prompt = screen.getByPlaceholderText(
      "Describe the filters you want to apply...",
    );
    fireEvent.change(prompt, { target: { value: "昨日のエラー" } });

    fireEvent.keyDown(prompt, { key: "Enter", isComposing: true });
    expect(mocks.mutateAsync).not.toHaveBeenCalled();

    fireEvent.keyDown(prompt, { key: "Enter" });
    expect(mocks.mutateAsync).toHaveBeenCalledWith({
      projectId: "project-id",
      prompt: "昨日のエラー",
    });
    await screen.findByText("Failed to generate filters, try again");
  });
});
