import preview from "@/.storybook/preview";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { type ComponentProps, useState } from "react";

import {
  ModernSessionSidebar,
  type ModernSessionSidebarTrace,
} from "@/src/features/sessions/ModernSessionSidebar";
import { type EventSessionTrace } from "@/src/features/sessions/sessionDetailPageTypes";
import { computeIdleGapSeconds } from "@/src/features/sessions/sessionIdleGap";
import { type FilterState } from "@langfuse/shared";

const traces = [
  {
    id: "turn-1",
    name: "Answer product question",
    timestamp: new Date("2026-01-01T12:00:00.000Z"),
    environment: "production",
    userId: "user-1",
    observationCount: 2,
    latencyMs: 60_000,
    totalCost: 0,
    usageDetails: {},
    costDetails: {},
    scores: [],
  },
  {
    id: "turn-2",
    name: "Resolve follow-up",
    timestamp: new Date("2026-01-01T12:02:00.000Z"),
    environment: "production",
    userId: "user-1",
    observationCount: 2,
    latencyMs: 60_000,
    totalCost: 0,
    usageDetails: {},
    costDetails: {},
    scores: [],
  },
  {
    id: "turn-3",
    name: "Summarize findings",
    timestamp: new Date("2026-01-01T12:08:00.000Z"),
    environment: "production",
    userId: "user-1",
    observationCount: 1,
    latencyMs: 30_000,
    totalCost: 0,
    usageDetails: {},
    costDetails: {},
    scores: [],
  },
] satisfies EventSessionTrace[];

const observationsByTraceId: Record<
  string,
  Array<{ id: string; name: string; type: string; latency: number | null }>
> = {
  "turn-1": [
    {
      id: "span-1",
      name: "Retrieve documentation",
      type: "SPAN",
      latency: 0.42,
    },
    {
      id: "generation-1",
      name: "Compose response",
      type: "GENERATION",
      latency: 1.8,
    },
  ],
  "turn-2": [
    { id: "tool-1", name: "Search knowledge base", type: "TOOL", latency: 0.7 },
    {
      id: "generation-2",
      name: "Write follow-up",
      type: "GENERATION",
      latency: 1.2,
    },
  ],
  "turn-3": [
    {
      id: "event-1",
      name: "Conversation closed",
      type: "EVENT",
      latency: null,
    },
  ],
};

const LARGE_SESSION_TURN_COUNT = 200;
const largeSessionTurnTopics = [
  "Troubleshoot API timeout",
  "Compare model performance",
  "Explain usage costs",
  "Debug missing traces",
  "Configure prompt versioning",
  "Review evaluation results",
  "Investigate ingestion delay",
  "Set up dataset testing",
];
const largeSessionData = Array.from(
  { length: LARGE_SESSION_TURN_COUNT },
  (_, index) => {
    const turnNumber = index + 1;
    const traceId = `large-turn-${turnNumber}`;
    const observations = [
      {
        id: `${traceId}-receive-message`,
        name: "Receive user message",
        type: "EVENT",
        latency: 0.01,
      },
      {
        id: `${traceId}-load-history`,
        name: "Load conversation history",
        type: "SPAN",
        latency: 0.08,
      },
      ...(turnNumber % 2 === 0
        ? [
            {
              id: `${traceId}-search-docs`,
              name: "Search product documentation",
              type: "TOOL",
              latency: 0.42,
            },
          ]
        : []),
      ...(turnNumber % 5 === 0
        ? [
            {
              id: `${traceId}-fetch-account`,
              name: "Fetch account context",
              type: "TOOL",
              latency: 0.27,
            },
          ]
        : []),
      {
        id: `${traceId}-generate-response`,
        name: "Generate assistant response",
        type: "GENERATION",
        latency: 0.9 + (turnNumber % 7) * 0.13,
      },
      {
        id: `${traceId}-validate-response`,
        name: "Validate response against policy",
        type: "SPAN",
        latency: 0.06,
      },
      {
        id: `${traceId}-persist-response`,
        name: "Persist assistant message",
        type: "EVENT",
        latency: 0.02,
      },
    ];

    return {
      trace: {
        id: traceId,
        name:
          largeSessionTurnTopics[index % largeSessionTurnTopics.length] ??
          "Continue conversation",
        timestamp: new Date(
          new Date("2026-01-01T12:00:00.000Z").getTime() + index * 90_000,
        ),
        environment: "production",
        userId: "large-session-user",
        observationCount: observations.length,
        latencyMs: Math.round(
          observations.reduce(
            (total, observation) => total + observation.latency,
            0,
          ) * 1_000,
        ),
        totalCost: 0,
        usageDetails: {},
        costDetails: {},
        scores: [],
      } satisfies EventSessionTrace,
      observations,
    };
  },
);
const largeSessionTraces = largeSessionData.map(({ trace }) => trace);
const largeSessionObservationsByTraceId = Object.fromEntries(
  largeSessionData.map(({ trace, observations }) => [trace.id, observations]),
);
const onFilterObservationByName = fn();

const toSidebarTraces = (
  sourceTraces: EventSessionTrace[],
  observations: Record<
    string,
    Array<{ id: string; name: string; type: string; latency: number | null }>
  >,
): ModernSessionSidebarTrace[] =>
  sourceTraces.map((trace, index) => ({
    trace,
    turnNumber: index + 1,
    idleGapSeconds:
      index === 0
        ? null
        : computeIdleGapSeconds(sourceTraces[index - 1]!, trace),
    observations: observations[trace.id] ?? [],
    hasMatchingTraceLevelIO: false,
  }));

const sidebarTraces = toSidebarTraces(traces, observationsByTraceId);
const largeSessionSidebarTraces = toSidebarTraces(
  largeSessionTraces,
  largeSessionObservationsByTraceId,
);

const activeFilters = [
  {
    column: "type",
    type: "stringOptions",
    operator: "any of",
    value: ["GENERATION", "SPAN"],
  },
  {
    column: "environment",
    type: "stringOptions",
    operator: "any of",
    value: ["production"],
  },
] satisfies FilterState;

const loadedArgs = {
  state: "loaded",
  traces: sidebarTraces,
  activeTraceId: "turn-2",
  filterControls: {
    activeFilterCount: 0,
    activeFilters: [],
    activeViewName: undefined,
    selectedViewId: null,
    matchingSystemPresetId: undefined,
    matchingSavedViewId: undefined,
    savedViews: [],
    onApplyPreset: fn(),
    onApplySavedView: fn(),
    onManageViews: fn(),
    onOpenFilterDialog: fn(),
    onClearFilters: fn(),
  },
  search: "",
  onSearchChange: fn(),
  expandedTraceIds: new Set(traces.map((trace) => trace.id)),
  onToggleTraceExpanded: fn(),
  onFilterObservationByName,
  onSelect: fn(),
  onVisibleTraceIdsChange: fn(),
  hasMoreObservations: false,
  isLoadingMoreObservations: false,
  observationLoadError: false,
  onLoadMoreObservations: fn(),
} satisfies Extract<
  ComponentProps<typeof ModernSessionSidebar>,
  { state: "loaded" }
>;

function assertLoadedArgs(
  args: ComponentProps<typeof ModernSessionSidebar>,
): asserts args is Extract<
  ComponentProps<typeof ModernSessionSidebar>,
  { state: "loaded" }
> {
  if (args.state !== "loaded") {
    throw new Error("Expected loaded sidebar args");
  }
}

function ModernSessionSidebarStory(
  args: ComponentProps<typeof ModernSessionSidebar>,
) {
  const [search, setSearch] = useState(
    args.state === "loaded" ? args.search : "",
  );
  const [expandedTraceIds, setExpandedTraceIds] = useState(
    args.state === "loaded" ? args.expandedTraceIds : new Set<string>(),
  );

  if (args.state === "loading") {
    return (
      <div className="h-screen w-[296px]">
        <ModernSessionSidebar state="loading" />
      </div>
    );
  }

  const normalizedSearch = search.trim().toLowerCase();
  const visibleTraces = normalizedSearch
    ? args.traces.flatMap<ModernSessionSidebarTrace>((sidebarTrace) => {
        const matchingObservations = sidebarTrace.observations?.filter(
          (observation) =>
            (observation.name ?? "").toLowerCase().includes(normalizedSearch),
        );
        const traceMatches = (sidebarTrace.trace.name ?? "")
          .toLowerCase()
          .includes(normalizedSearch);
        if (!traceMatches && matchingObservations?.length === 0) return [];
        return [{ ...sidebarTrace, observations: matchingObservations }];
      })
    : args.traces;

  return (
    <div className="h-screen w-[296px]">
      <ModernSessionSidebar
        {...args}
        traces={visibleTraces}
        search={search}
        onSearchChange={(nextSearch) => {
          setSearch(nextSearch);
          args.onSearchChange(nextSearch);
        }}
        expandedTraceIds={expandedTraceIds}
        onToggleTraceExpanded={(traceId) => {
          setExpandedTraceIds((current) => {
            const next = new Set(current);
            if (next.has(traceId)) next.delete(traceId);
            else next.add(traceId);
            return next;
          });
          args.onToggleTraceExpanded(traceId);
        }}
      />
    </div>
  );
}

const meta = preview.meta({
  component: ModernSessionSidebar,
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
  render: (args) => <ModernSessionSidebarStory {...args} />,
});

export default meta;

export const Default = meta.story({ args: loadedArgs });

export const FlatObservations = meta.story({
  name: "(Test) Flat observations",
  args: {
    ...loadedArgs,
    observationLayout: "flat",
    filterControls: undefined,
    peekTraceId: "turn-1",
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("region", { name: "Session observations" }),
    ).toBeInTheDocument();
    const observation = await canvas.findByText("Compose response");
    const trace = canvas.getByRole("group", {
      name: "Answer product question",
    });
    await expect(trace).toContainElement(observation);
    await expect(trace).toHaveAttribute("data-peeked", "true");
    await expect(
      canvas.getByText("Answer product question"),
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("textbox", { name: "Search session" }),
    ).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Customize view" }),
    ).not.toBeInTheDocument();
    await userEvent.click(observation);
    if (args.state === "loaded") {
      await expect(args.onSelect).toHaveBeenCalledWith(0, "generation-1");
      await userEvent.click(
        canvas.getByRole("button", { name: "1 Answer product question" }),
      );
      await expect(args.onSelect).toHaveBeenLastCalledWith(0);
    }
  },
});

export const FlatRootObservation = meta.story({
  name: "(Test) Flat root observation",
  args: {
    ...loadedArgs,
    observationLayout: "flat",
    traces: loadedArgs.traces.slice(0, 1).map((trace) => ({
      ...trace,
      observations: [
        {
          id: `t-${trace.trace.id}`,
          name: "Root observation",
          type: "SPAN",
          latency: null,
        },
      ],
    })),
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(
      await within(canvasElement).findByText("Root observation"),
    );
    if (args.state === "loaded") {
      await expect(args.onSelect).toHaveBeenCalledWith(
        0,
        `t-${args.traces[0]!.trace.id}`,
      );
    }
  },
});

export const FlatEmptyObservations = meta.story({
  name: "(Test) Flat empty observations",
  args: {
    ...loadedArgs,
    observationLayout: "flat",
    traces: loadedArgs.traces.slice(0, 1).map((trace) => ({
      ...trace,
      observations: [],
      hasMatchingTraceLevelIO: false,
    })),
  },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("No child observations"),
    ).toBeInTheDocument();
  },
});

export const DarkMode = meta.story({
  args: {
    ...loadedArgs,
    traces: [
      sidebarTraces[0]!,
      {
        ...sidebarTraces[1]!,
        observations: [],
        hasMatchingTraceLevelIO: true,
      },
      { ...sidebarTraces[2]!, observations: [] },
    ],
    activeTraceId: "turn-1",
    filterControls: {
      ...loadedArgs.filterControls,
      activeFilterCount: 2,
      activeFilters: [
        {
          column: "hasInput",
          type: "boolean",
          operator: "=",
          value: true,
        },
        {
          column: "hasOutput",
          type: "boolean",
          operator: "=",
          value: true,
        },
      ],
      activeViewName: "All observations with I/O",
      selectedViewId: "__langfuse_with_io__",
      matchingSystemPresetId: "__langfuse_with_io__",
    },
  },
  globals: { theme: "dark" },
});

export const ActiveFilters = meta.story({
  args: {
    ...loadedArgs,
    filterControls: {
      ...loadedArgs.filterControls,
      activeFilterCount: 2,
      activeFilters,
    },
  },
});

export const ActiveView = meta.story({
  args: {
    ...loadedArgs,
    filterControls: {
      ...loadedArgs.filterControls,
      activeFilterCount: 2,
      activeFilters,
      activeViewName: "All observations with I/O",
      selectedViewId: "__langfuse_with_io__",
      matchingSystemPresetId: "__langfuse_with_io__",
    },
  },
});

export const TraceLevelIOOnly = meta.story({
  args: {
    ...loadedArgs,
    traces: [
      {
        ...sidebarTraces[0]!,
        observations: [],
        hasMatchingTraceLevelIO: true,
      },
    ],
    activeTraceId: "turn-1",
    expandedTraceIds: new Set(["turn-1"]),
    filterControls: {
      ...loadedArgs.filterControls,
      activeFilterCount: 2,
      activeFilters: [
        {
          column: "hasInput",
          type: "boolean",
          operator: "=",
          value: true,
        },
        {
          column: "hasOutput",
          type: "boolean",
          operator: "=",
          value: true,
        },
      ],
      activeViewName: "All observations with I/O",
      selectedViewId: "__langfuse_with_io__",
      matchingSystemPresetId: "__langfuse_with_io__",
    },
  },
});

export const LargeSession = meta.story({
  args: {
    ...loadedArgs,
    traces: largeSessionSidebarTraces,
    activeTraceId: "large-turn-1",
    expandedTraceIds: new Set(largeSessionTraces.map((trace) => trace.id)),
  },
});

export const LoadingTurns = meta.story({
  args: {
    state: "loading",
  },
});

export const LoadingObservations = meta.story({
  args: {
    ...loadedArgs,
    traces: sidebarTraces.map((sidebarTrace) => ({
      ...sidebarTrace,
      observations: undefined,
    })),
  },
});

export const ObservationLoadError = meta.story({
  args: {
    ...loadedArgs,
    traces: [],
    activeTraceId: undefined,
    search: "missing",
    expandedTraceIds: new Set(),
    observationLoadError: true,
  },
});

export const TestSelectsFilteredTurnByStableNumber = meta.story({
  name: "(Test) Selects filtered turn by stable number",
  args: {
    ...loadedArgs,
    traces: [
      {
        ...sidebarTraces[2]!,
        turnNumber: 3,
        observations: [
          {
            id: "observation-3",
            name: "Matching observation",
            type: "SPAN",
            latency: 0.5,
          },
        ],
      },
    ],
    activeTraceId: "turn-3",
    search: "matching",
    expandedTraceIds: new Set(["turn-3"]),
    onSelect: fn(),
  },
  play: async ({ args, canvasElement }) => {
    assertLoadedArgs(args);
    const canvas = within(canvasElement);
    await expect(canvas.getByText("3")).toBeInTheDocument();
    await expect(canvas.getByText("Matching observation")).toBeInTheDocument();

    await userEvent.click(
      canvas.getByRole("button", { name: /Summarize findings/i }),
    );
    await expect(args.onSelect).toHaveBeenCalledWith(2);
  },
});

export const TestSelectsObservation = meta.story({
  name: "(Test) Selects observation",
  args: {
    ...loadedArgs,
    onSelect: fn(),
  },
  play: async ({ args, canvasElement }) => {
    assertLoadedArgs(args);
    const canvas = within(canvasElement);

    await userEvent.click(
      await canvas.findByRole("button", { name: /^Search knowledge base\b/i }),
    );
    await expect(args.onSelect).toHaveBeenCalledWith(1, "tool-1");
  },
});

export const TestLoadsUnderfilledSearchResults = meta.story({
  name: "(Test) Loads underfilled search results",
  args: {
    ...loadedArgs,
    traces: [sidebarTraces[0]!],
    activeTraceId: "turn-1",
    search: "retrieve",
    expandedTraceIds: new Set(["turn-1"]),
    hasMoreObservations: true,
    onVisibleTraceIdsChange: fn(),
    onViewportUnderfilled: fn(),
  },
  play: async ({ args }) => {
    assertLoadedArgs(args);
    await waitFor(() => {
      expect(args.onVisibleTraceIdsChange).toHaveBeenCalledWith(["turn-1"]);
      expect(args.onViewportUnderfilled).toHaveBeenCalled();
    });
  },
});

export const TestLoadsNearListEnd = meta.story({
  name: "(Test) Loads near list end",
  args: {
    ...loadedArgs,
    traces: largeSessionSidebarTraces,
    activeTraceId: "large-turn-1",
    expandedTraceIds: new Set(largeSessionTraces.map((trace) => trace.id)),
    hasMoreObservations: true,
    onLoadMoreObservations: fn(),
  },
  play: async ({ args, canvasElement }) => {
    assertLoadedArgs(args);
    const canvas = within(canvasElement);
    const region = canvas.getByRole("region", { name: "Session turns" });

    await waitFor(() => {
      expect(region.scrollHeight).toBeGreaterThan(region.clientHeight);
    });
    region.scrollTop = region.scrollHeight;
    region.dispatchEvent(new Event("scroll", { bubbles: true }));

    await waitFor(() => {
      expect(args.onLoadMoreObservations).toHaveBeenCalled();
    });
  },
});

export const TestDistinguishesTraceLevelIO = meta.story({
  name: "(Test) Distinguishes trace-level I/O",
  args: {
    ...loadedArgs,
    traces: [
      {
        ...sidebarTraces[0]!,
        observations: [],
        hasMatchingTraceLevelIO: true,
      },
      {
        ...sidebarTraces[1]!,
        observations: [],
      },
    ],
    activeTraceId: "turn-1",
    expandedTraceIds: new Set(["turn-1", "turn-2"]),
    filterControls: {
      ...loadedArgs.filterControls,
      activeFilterCount: 1,
    },
    onSelect: fn(),
  },
  play: async ({ args, canvasElement }) => {
    assertLoadedArgs(args);
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Trace-level I/O only")).toBeInTheDocument();
    await expect(
      canvas.getByText("No matching child observations"),
    ).toBeInTheDocument();

    await userEvent.click(canvas.getByText("Trace-level I/O only"));
    await expect(args.onSelect).toHaveBeenCalledWith(0);
  },
});
