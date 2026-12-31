import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { UploadDatasetCsv } from "./UploadDatasetCsv";

it("rejects a header-only CSV and accepts a retry with data", async () => {
  const setPreview = vi.fn();
  const setCsvFile = vi.fn();
  const { container } = render(
    <UploadDatasetCsv setPreview={setPreview} setCsvFile={setCsvFile} />,
  );
  const input = container.querySelector('input[type="file"]')!;
  const csv = (contents: string) =>
    new File([contents], "items.csv", { type: "text/csv" });
  const upload = (file: File) =>
    fireEvent.change(input, { target: { files: [file] } });

  upload(csv("input,expected\n\n"));
  await waitFor(() => {
    expect(setPreview).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /at least one data row/i,
    );
  });
  expect(screen.getByRole("alert")).toBeVisible();
  expect(setCsvFile).not.toHaveBeenCalled();

  upload(new File(["notes"], "notes.txt", { type: "text/plain" }));
  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent(/file type/i),
  );

  const file = csv("input,expected\nquestion,answer\n");
  upload(file);
  await waitFor(() =>
    expect(setPreview).toHaveBeenCalledWith(
      expect.objectContaining({ previewRows: [["question", "answer"]] }),
    ),
  );
  expect(setCsvFile).toHaveBeenCalledWith(file);
  expect(screen.getByRole("alert")).toBeEmptyDOMElement();
});
