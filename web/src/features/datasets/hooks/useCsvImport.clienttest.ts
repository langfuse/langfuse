import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FieldMappingType } from "../lib/csv/types";
import { useCsvImport } from "./useCsvImport";

const createItems = vi.hoisted(() => vi.fn());

vi.mock("@/src/utils/api", () => ({
  api: {
    datasets: {
      createManyDatasetItems: {
        useMutation: () => ({ mutateAsync: createItems }),
      },
    },
    useUtils: () => ({ datasets: { invalidate: vi.fn() } }),
  },
}));

it("tracks a CSV import from the first batch through a failed validation and retry", async () => {
  const csvFile = new File(["question\nWhere is my order?\n"], "questions.csv");
  const firstBatch = Promise.withResolvers();
  createItems.mockReturnValueOnce(firstBatch.promise).mockResolvedValueOnce({
    success: true,
  });
  const { result } = renderHook(() =>
    useCsvImport({
      projectId: "project",
      datasetId: "dataset",
      csvFile,
      input: {
        type: FieldMappingType.FREEFORM,
        columns: [{ name: "question", samples: [], inferredType: "string" }],
      },
      expectedOutput: { type: FieldMappingType.FREEFORM, columns: [] },
      metadata: [],
    }),
  );

  let firstImport: Promise<boolean>;
  act(() => {
    firstImport = result.current.execute(false);
  });
  expect(result.current.progress.status).toBe("processing");
  await waitFor(() => expect(createItems).toHaveBeenCalledTimes(1));
  expect(result.current.progress.status).toBe("processing");

  await act(async () => {
    firstBatch.resolve({
      success: false,
      validationErrors: [{ itemIndex: 0, field: "input", errors: [] }],
    });
    expect(await firstImport).toBe(false);
  });
  expect(result.current.progress.status).toBe("not-started");

  await act(async () => {
    await result.current.execute(false);
  });
  expect(createItems).toHaveBeenCalledTimes(2);
  expect(result.current.progress).toEqual({
    status: "complete",
    totalItems: 1,
    processedItems: 1,
  });
});
