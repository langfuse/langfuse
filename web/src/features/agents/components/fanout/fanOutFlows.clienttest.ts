import { countFanOutTraces, countsFromCalls, fanOutFlows } from "./fanOutFlows";

const call = (from: string, to: string, count: number) => ({
  from,
  to,
  count,
});
const columns = (flows: ReturnType<typeof fanOutFlows>) =>
  Object.fromEntries(flows.nodes.map((node) => [node.name, node.column]));
const values = (flows: ReturnType<typeof fanOutFlows>) =>
  Object.fromEntries(flows.nodes.map((node) => [node.name, node.value]));
const drawn = (flows: ReturnType<typeof fanOutFlows>) =>
  flows.links.map((link) => `${link.source}>${link.target}:${link.value}`);

describe("fanOutFlows", () => {
  it("puts an agent in the column of its longest call path", () => {
    const flows = fanOutFlows({
      entries: [{ name: "A", count: 10 }],
      calls: [call("A", "B", 6), call("A", "C", 4), call("B", "C", 5)],
    });
    expect(columns(flows)).toEqual({ "All traces": 0, A: 1, B: 2, C: 3 });
    expect(drawn(flows)).toContain("agent:A>agent:C:4");
  });

  it("ends paths in the fifth column and does not draw calls inside it", () => {
    const flows = fanOutFlows({
      entries: [{ name: "A", count: 9 }],
      calls: [
        call("A", "B", 9),
        call("B", "C", 9),
        call("C", "D", 9),
        call("D", "E", 7),
        call("E", "F", 3),
      ],
    });
    expect(columns(flows)).toMatchObject({ D: 4, E: 4, F: 4 });
    expect(drawn(flows)).toEqual([
      "entry>agent:A:9",
      "agent:A>agent:B:9",
      "agent:B>agent:C:9",
      "agent:C>agent:D:9",
    ]);
    // The call from D still counts for E.
    expect(values(flows)).toMatchObject({ D: 9, E: 7, F: 3 });
  });

  it("values a node at the larger of what reaches it and what it sends on", () => {
    const flows = fanOutFlows({
      entries: [{ name: "A", count: 10 }],
      calls: [call("A", "B", 3), call("B", "C", 5), call("A", "D", 4)],
    });
    expect(values(flows)).toEqual({
      "All traces": 10,
      A: 10,
      B: 5,
      C: 5,
      D: 4,
    });
  });

  it("folds several agents under 2% of the total into one node per column", () => {
    const flows = fanOutFlows({
      entries: [
        { name: "Big", count: 98 },
        { name: "Tiny", count: 1 },
        { name: "Small", count: 1 },
      ],
      calls: [call("Tiny", "Sink", 1), call("Small", "Sink", 1)],
    });
    expect(
      flows.nodes.map((node) => [node.name, node.column, node.value]),
    ).toEqual([
      ["All traces", 0, 100],
      ["Big", 1, 98],
      ["2 other agents", 1, 2],
      ["Sink", 2, 2],
    ]);
    expect(drawn(flows)).toEqual([
      "entry>agent:Big:98",
      "entry>other:1:2",
      "other:1>agent:Sink:2",
    ]);
    expect(flows.agents).toBe(4);
  });

  it("leaves a call back up the path out and counts it", () => {
    const flows = fanOutFlows({
      entries: [{ name: "A", count: 5 }],
      calls: [call("A", "B", 5), call("B", "A", 20), call("B", "B", 2)],
    });
    expect(flows.loops).toBe(2);
    expect(drawn(flows)).toEqual(["entry>agent:A:5", "agent:A>agent:B:5"]);
    expect(values(flows)).toEqual({ "All traces": 5, A: 5, B: 5 });
  });

  it("keeps the order it is given", () => {
    const flows = fanOutFlows(
      {
        entries: [
          { name: "Low", count: 1 },
          { name: "High", count: 9 },
        ],
        calls: [],
      },
      { order: ["Low", "High"], foldBelow: 0 },
    );
    expect(flows.nodes.map((node) => node.name)).toEqual([
      "All traces",
      "Low",
      "High",
    ]);
  });
});

describe("fanOutFlows rows", () => {
  it("folds the smallest agents of a column with more rows than the chart holds", () => {
    const flows = fanOutFlows(
      {
        entries: Array.from({ length: 12 }, (_, index) => ({
          name: "A" + index,
          count: 100 - index,
        })),
        calls: [],
      },
      { foldBelow: 0 },
    );
    const first = flows.nodes.filter((node) => node.column === 1);
    expect(first.map((node) => node.name)).toEqual([
      ...Array.from({ length: 9 }, (_, index) => "A" + index),
      "3 other agents",
    ]);
    expect(first.at(-1)?.value).toBe(91 + 90 + 89);
  });
});

describe("countFanOutTraces", () => {
  const traces = [
    {
      entries: [{ name: "Router", runs: 2 }],
      pairs: [
        { from: "Router", to: "Writer", runs: 3 },
        { from: "Router", to: "Writer", runs: 3 },
        { from: "Writer", to: "Judge", runs: 1 },
      ],
    },
    {
      entries: [
        { name: "Router", runs: 1 },
        { name: "Cron", runs: 1 },
      ],
      pairs: [{ from: "Cron", to: "Judge", runs: 1 }],
    },
    {
      entries: [{ name: "Cron", runs: 1 }],
      pairs: [{ from: "Cron", to: "Judge", runs: 2 }],
    },
  ];

  it("counts each trace once per entry agent and per pair", () => {
    expect(countFanOutTraces(traces, null)).toEqual({
      entries: [
        { name: "Router", count: 2 },
        { name: "Cron", count: 2 },
      ],
      calls: [
        call("Router", "Writer", 1),
        call("Writer", "Judge", 1),
        call("Cron", "Judge", 2),
      ],
      traces: 3,
    });
  });

  it("keeps unique trace labels separate from the space needed by parallel calls", () => {
    const sample = [
      {
        entries: [
          { name: "Router", runs: 1 },
          { name: "Cron", runs: 1 },
        ],
        pairs: [
          { from: "Router", to: "Writer", runs: 1 },
          { from: "Router", to: "Judge", runs: 2 },
        ],
      },
    ];
    const flows = fanOutFlows(countFanOutTraces(sample, null), {
      traceSample: sample,
    });
    expect(flows.nodes.find((node) => node.kind === "entry")).toMatchObject({
      value: 2,
      sampleCount: 1,
    });
    expect(flows.nodes.find((node) => node.name === "Router")).toMatchObject({
      value: 2,
      sampleCount: 1,
    });
    expect(
      flows.nodes.find((node) => node.name === "Writer")?.columnCount,
    ).toBe(1);
  });

  it("counts runs instead when asked", () => {
    expect(countFanOutTraces(traces, null, "runs")).toEqual({
      entries: [
        { name: "Router", count: 3 },
        { name: "Cron", count: 2 },
      ],
      calls: [
        call("Router", "Writer", 3),
        call("Writer", "Judge", 1),
        call("Cron", "Judge", 3),
      ],
      traces: 3,
    });
  });

  it("starts at one entry agent: its traces and only what it reaches", () => {
    expect(countFanOutTraces(traces, "Router")).toEqual({
      entries: [{ name: "Router", count: 2 }],
      calls: [call("Router", "Writer", 1), call("Writer", "Judge", 1)],
      traces: 2,
    });
  });
});

describe("counts without traces", () => {
  it("takes agents nobody calls as entries", () => {
    const counts = countsFromCalls(
      ["A", "B", "C", "Idle"],
      [call("A", "C", 4), call("B", "C", 2)],
    );
    expect(counts.entries).toEqual([
      { name: "A", count: 4 },
      { name: "B", count: 2 },
      { name: "Idle", count: 1 },
    ]);
  });
});
