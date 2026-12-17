import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import {
  SkillLabelsSelect,
  SkillTagsSelect,
} from "@/src/features/skills/components/SkillMetadataSelect";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("SkillMetadataSelect inline feedback", () => {
  it("shows a Saved micro-confirmation before closing the labels popover", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <SkillLabelsSelect
        value={[]}
        options={["production"]}
        disabled={false}
        isSaving={false}
        showOnlyOnHover={false}
        onSave={onSave}
      />,
      { wrapper: LayerProvider },
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Labels" }));
    fireEvent.click(screen.getByRole("button", { name: "production" }));

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Save and promote to production" }),
      );
      await Promise.resolve();
    });

    expect(onSave).toHaveBeenCalledWith(["production"]);
    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByRole("button", { name: "Saved" })).toBeNull();
  });

  it("keeps the popover open and shows an inline error when saving labels fails", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(new Error("Couldn't update the labels. Try again."));

    render(
      <SkillLabelsSelect
        value={[]}
        options={["production"]}
        disabled={false}
        isSaving={false}
        showOnlyOnHover={false}
        onSave={onSave}
      />,
      { wrapper: LayerProvider },
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Labels" }));
    fireEvent.click(screen.getByRole("button", { name: "production" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Save and promote to production" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't update the labels. Try again.",
    );
    expect(
      screen.getByRole("button", { name: "Save and promote to production" }),
    ).toBeInTheDocument();
  });

  it("keeps the popover open and shows an inline error when saving tags fails", async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(new Error("Couldn't update the tags. Try again."));

    render(
      <SkillTagsSelect
        value={[]}
        options={["ops"]}
        disabled={false}
        isSaving={false}
        onSave={onSave}
      />,
      { wrapper: LayerProvider },
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Tags" }));
    fireEvent.click(screen.getByRole("button", { name: "ops" }));
    fireEvent.click(screen.getByRole("button", { name: "Save tags" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't update the tags. Try again.",
    );
    expect(
      screen.getByRole("button", { name: "Save tags" }),
    ).toBeInTheDocument();
  });
});
