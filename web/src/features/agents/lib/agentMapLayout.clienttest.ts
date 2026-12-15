import { layoutAgentMap } from "./agentMapLayout";

const agent = (name: string) => ({ name, nameWidth: 80, countWidth: 20 });
const call = (from: string, to: string, calls: number) => ({
  from,
  to,
  calls,
  labelWidth: 16,
});

describe("layoutAgentMap", () => {
  it("puts callers above the agents they call and agents without calls in the tray", () => {
    const layout = layoutAgentMap({
      agents: ["Router", "Writer", "Reviewer", "Idle"].map(agent),
      calls: [
        call("Router", "Writer", 9),
        call("Writer", "Reviewer", 5),
        // The lighter half of a two-way pair points back up.
        call("Reviewer", "Writer", 2),
        call("Router", "Not listed", 1),
      ],
      width: 900,
      height: 480,
    });
    const y = (name: string) =>
      layout.nodes.find((node) => node.name === name)?.y ?? Number.NaN;

    expect(y("Router")).toBeLessThan(y("Writer"));
    expect(y("Writer")).toBeLessThan(y("Reviewer"));
    expect(layout.edges.map((edge) => edge.from + " > " + edge.to)).toEqual([
      "Router > Writer",
      "Writer > Reviewer",
      "Reviewer > Writer",
    ]);
    expect(y("Idle")).toBeGreaterThan(layout.tray?.y ?? Number.NaN);
  });
});
