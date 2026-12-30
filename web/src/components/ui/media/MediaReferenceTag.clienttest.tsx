import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MediaReferenceTag } from "./MediaReferenceTag";
import { classifyMediaValue } from "./mediaUtils";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";

vi.mock("./useResolvedMedia", () => ({
  useResolvedMedia: () => ({
    status: "ready",
    url: "data:text/plain,original%20oversized%20field",
    contentLength: 2.5 * 1024 * 1024,
    refreshIfNeeded: async () => undefined,
  }),
}));

describe("MediaReferenceTag", () => {
  it("keeps focus on the media trigger when resolution starts", async () => {
    const descriptor = classifyMediaValue(
      "@@@langfuseMedia:type=image/png|id=image|source=bytes@@@",
    );

    expect(descriptor).not.toBeNull();
    render(<MediaReferenceTag descriptor={descriptor!} />, {
      wrapper: LayerProvider,
    });

    const trigger = screen.getByRole("button", { name: "PNG media" });
    act(() => trigger.focus());
    fireEvent.click(trigger);

    expect(await screen.findByText("image/png")).toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("renders a field-limit media reference as an attachment", async () => {
    const descriptor = classifyMediaValue(
      "@@@langfuseMedia:type=text/plain|id=oversized-field|source=field_size_limit@@@",
    );

    expect(descriptor).not.toBeNull();
    render(<MediaReferenceTag descriptor={descriptor!} />, {
      wrapper: LayerProvider,
    });

    const attachment = screen.getByRole("button", {
      name: "Full value attached media",
    });
    fireEvent.click(attachment);

    expect(
      await screen.findByText(
        "This field was too large to process inline, so Langfuse saved the complete original value as an attachment at ingestion.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Open original" }),
    ).toBeInTheDocument();
    expect(screen.getByText("2.50 MB")).toBeInTheDocument();
  });
});
