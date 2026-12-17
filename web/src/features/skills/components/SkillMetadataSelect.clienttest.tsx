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
  SAVED_CONFIRMATION_MS,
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
      vi.advanceTimersByTime(SAVED_CONFIRMATION_MS);
    });
    expect(screen.queryByRole("button", { name: "Saved" })).toBeNull();
  });

  it("blocks Escape dismissal while saving labels so a late failure stays visible", async () => {
    let rejectSave!: (error: Error) => void;
    const onSave = vi.fn(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );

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

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.getByRole("button", { name: "production" })).toBeDisabled();
    expect(
      screen.getByPlaceholderText("Search or create label…"),
    ).toBeDisabled();

    await act(async () => {
      rejectSave(new Error("Couldn't update the labels. Try again."));
      await Promise.resolve();
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't update the labels. Try again.",
    );
  });

  it("cancels Saved auto-close when the user starts searching for another label", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn().mockResolvedValue(true);

    render(
      <SkillLabelsSelect
        value={[]}
        options={["production", "staging"]}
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

    expect(screen.getByRole("button", { name: "Saved" })).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("Search or create label…"), {
      target: { value: "stag" },
    });

    act(() => {
      vi.advanceTimersByTime(SAVED_CONFIRMATION_MS);
    });

    expect(screen.getByPlaceholderText("Search or create label…")).toHaveValue(
      "stag",
    );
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
