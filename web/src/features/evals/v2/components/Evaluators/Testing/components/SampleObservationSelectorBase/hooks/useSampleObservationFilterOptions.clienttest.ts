import { renderHook } from "@testing-library/react";
import { EvalTargetObject, TopicsTargetObject } from "@langfuse/shared";

import {
  EVALUATOR_FIELD_REGISTRY,
  TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY,
} from "@/src/features/evals/v2/constants/evaluatorSearchRegistry";
import { useSampleObservationFilterOptions } from "./useSampleObservationFilterOptions";

const { useEventsFilterOptionsMock } = vi.hoisted(() => ({
  useEventsFilterOptionsMock: vi.fn(),
}));

vi.mock("@/src/features/events/hooks/useEventsFilterOptions", () => ({
  useEventsFilterOptions: useEventsFilterOptionsMock,
}));

const refiningFilter = [
  {
    column: "environment",
    type: "stringOptions" as const,
    operator: "any of" as const,
    value: ["production"],
  },
];

describe("useSampleObservationFilterOptions", () => {
  beforeEach(() => {
    useEventsFilterOptionsMock.mockReturnValue({
      filterOptions: {
        environment: [
          { value: "langfuse-code-eval" },
          { value: "langfuse-prompt-experiment" },
          { value: "production" },
        ],
        traceTags: [{ value: "customer-facing" }],
      },
      isFilterOptionsPending: false,
    });
  });

  it("derives query and builder values from the same filter options", () => {
    const { result } = renderHook(() =>
      useSampleObservationFilterOptions({
        projectId: "project-id",
        startTimeFilter: [],
        refiningFilter,
        filterMode: "builder",
        datasetOptions: [{ id: "dataset-id", name: "Support tickets" }],
        mapObservedOptions: (observed) => observed,
        activeRegistry: EVALUATOR_FIELD_REGISTRY,
        targetObject: EvalTargetObject.EVENT,
      }),
    );

    expect(useEventsFilterOptionsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        refiningFilter,
        lazy: false,
        columns: expect.arrayContaining(["environment", "traceTags"]),
      }),
    );
    expect(
      result.current.searchRegistry.fields
        .find((field) => field.id === "datasetName")
        ?.displayValueByFilterValue?.get("dataset-id"),
    ).toBe("Support tickets");
    expect(result.current.observed?.environment).toEqual([
      { value: "langfuse-prompt-experiment" },
      { value: "production" },
    ]);
    expect(result.current.observed?.datasetName).toEqual([
      { value: "Support tickets" },
    ]);

    expect(
      result.current.builderColumns.find(
        (column) => column.id === "environment",
      ),
    ).toMatchObject({
      options: [
        { value: "langfuse-prompt-experiment" },
        { value: "production" },
      ],
    });
    expect(
      result.current.builderColumns.find((column) => column.id === "tags"),
    ).toMatchObject({ options: [{ value: "customer-facing" }] });
    expect(
      result.current.builderColumns.find(
        (column) => column.id === "experimentDatasetId",
      ),
    ).toMatchObject({
      options: [{ value: "dataset-id", displayValue: "Support tickets" }],
    });
  });

  it("offers no experiment filters for trace scope", () => {
    const experimentColumns = [
      "experimentId",
      "experimentName",
      "experimentDatasetId",
      "isExperimentItemRootSpan",
    ];
    const { result } = renderHook(() =>
      useSampleObservationFilterOptions({
        projectId: "project-id",
        startTimeFilter: [],
        refiningFilter,
        filterMode: "builder",
        datasetOptions: [],
        mapObservedOptions: (observed) => observed,
        activeRegistry: TRACE_TRANSCRIPT_SAMPLE_FIELD_REGISTRY,
        targetObject: TopicsTargetObject,
      }),
    );

    const queryColumns = result.current.searchRegistry.fields.map(
      (field) => field.filterColumn ?? field.id,
    );
    expect(queryColumns).toContain("isRootObservation");
    expect(
      queryColumns.filter((column) => experimentColumns.includes(column)),
    ).toEqual([]);
    // Hidden unless already selected, so saved filters stay removable.
    expect(result.current.queryOnlyColumnIds).toEqual(
      expect.arrayContaining(experimentColumns),
    );
    expect(result.current.observed?.environment).toEqual([
      { value: "production" },
    ]);
    expect(
      result.current.builderColumns.find(
        (column) => column.id === "environment",
      ),
    ).toMatchObject({ options: [{ value: "production" }] });
  });
});
