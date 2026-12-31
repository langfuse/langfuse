import { type FanOutLink, type FanOutNode, layoutFanOut } from "./fanOutLayout";

const node = (id: string, column: number, value: number): FanOutNode => ({
  id,
  name: id,
  kind: column === 0 ? "entry" : "agent",
  column,
  value,
});
const link = (source: string, target: string, value: number): FanOutLink => ({
  source,
  target,
  value,
});

describe("layoutFanOut", () => {
  it("sizes bars by value, 30px apart, each column centred on the chart", () => {
    const layout = layoutFanOut({
      nodes: [node("all", 0, 100), node("a", 1, 60), node("b", 1, 40)],
      links: [],
      width: 1240,
    });
    const place = (id: string) => {
      const { y, height } = layout.nodes.find((item) => item.id === id)!;
      return { y, height };
    };
    expect(layout.height).toBe(560);
    expect(place("all")).toEqual({ y: 80, height: 400 });
    expect(place("a")).toEqual({ y: 65, height: 240 });
    expect(place("b")).toEqual({ y: 335, height: 160 });
  });

  it("shrinks the bars so a column of many agents stays inside the chart, labels apart", () => {
    const layout = layoutFanOut({
      nodes: [
        node("all", 0, 1000),
        node("big", 1, 900),
        ...Array.from({ length: 9 }, (_, index) =>
          node("small" + index, 1, 11),
        ),
      ],
      links: [],
      width: 1240,
    });
    expect(layout.height).toBe(560);
    const centres = layout.nodes
      .filter((item) => item.column === 1)
      .map((item) => item.y + item.height / 2);
    const closest = Math.min(
      ...centres.slice(1).map((y, index) => y - centres[index]),
    );
    expect(closest).toBeGreaterThanOrEqual(37.9);
  });

  it("lifts a short bar to the minimum and fills it, without shrinking a taller bar", () => {
    const nodes = [
      node("big", 0, 100),
      node("tiny", 0, 1),
      node("rest", 1, 100),
    ];
    const links = [link("tiny", "rest", 1)];
    const plain = layoutFanOut({ nodes, links, width: 1240 });
    const floored = layoutFanOut({ nodes, links, width: 1240, minBar: 8 });
    const height = (layout: ReturnType<typeof layoutFanOut>, id: string) =>
      layout.nodes.find((item) => item.id === id)!.height;

    expect(height(plain, "tiny")).toBeLessThan(8);
    expect(height(floored, "tiny")).toBe(8);
    expect(height(floored, "big")).toBe(height(plain, "big"));
    expect(height(floored, "rest")).toBe(height(plain, "rest"));
    const band = floored.bands[0];
    expect(band.sourceY[1] - band.sourceY[0]).toBe(8);
    expect(band.targetY[1] - band.targetY[0]).toBeCloseTo(
      height(floored, "rest") / 100,
      2,
    );
  });

  it("tapers a band into a bar drawn smaller than its value", () => {
    const layout = layoutFanOut({
      nodes: [node("all", 0, 100), { ...node("rest", 1, 100), drawnValue: 25 }],
      links: [link("all", "rest", 100)],
      width: 1240,
    });
    const [band] = layout.bands;
    expect(band.value).toBe(100);
    expect(band.sourceY[1] - band.sourceY[0]).toBe(400);
    expect(band.targetY[1] - band.targetY[0]).toBe(100);
  });

  it("scales the column positions with the width", () => {
    const nodes = [0, 1, 2, 3, 4].map((column) =>
      node("n" + column, column, 1),
    );
    const at = (width: number) =>
      layoutFanOut({ nodes, links: [], width }).columns.map(
        (column) => column.x,
      );
    expect(at(1240)).toEqual([0, 270, 550, 820, 1060]);
    expect(at(620)).toEqual([0, 135, 275, 410, 530]);
  });

  it("stacks bands by where the agent at their other end sits", () => {
    const layout = layoutFanOut({
      nodes: [
        node("all", 0, 100),
        node("a", 1, 60),
        node("b", 1, 40),
        node("c", 2, 50),
        node("d", 2, 50),
      ],
      // Listed against the node order on purpose.
      links: [
        link("b", "d", 30),
        link("b", "c", 10),
        link("a", "d", 20),
        link("a", "c", 40),
      ],
      width: 1240,
    });
    const band = (key: string) =>
      layout.bands.find((item) => item.key === key)!;
    const a = layout.nodes.find((item) => item.id === "a")!;
    const c = layout.nodes.find((item) => item.id === "c")!;
    const d = layout.nodes.find((item) => item.id === "d")!;
    // Leaving a: the band to c, the upper target, sits above the band to d.
    expect(band("a>c").sourceY).toEqual([a.y, a.y + 160]);
    expect(band("a>d").sourceY).toEqual([a.y + 160, a.y + 240]);
    // Arriving: the band from a, the upper source, sits above the band from b.
    expect(band("a>c").targetY).toEqual([c.y, c.y + 160]);
    expect(band("b>c").targetY).toEqual([c.y + 160, c.y + 200]);
    expect(band("a>d").targetY).toEqual([d.y, d.y + 80]);
    expect(band("b>d").targetY).toEqual([d.y + 80, d.y + 200]);
    expect(band("a>c").d).toBe(
      `M276 ${a.y}C413 ${a.y} 413 ${c.y} 550 ${c.y}` +
        `L550 ${c.y + 160}C413 ${c.y + 160} 413 ${a.y + 160} 276 ${a.y + 160}Z`,
    );
  });

  it("moves a column right of the text before it and grows for the last column's text", () => {
    const layout = layoutFanOut({
      nodes: [node("all", 0, 1), node("a", 1, 1), node("b", 2, 1)],
      links: [],
      width: 1240,
      textWidths: [40, 400, 700],
    });
    expect(layout.columns.map((column) => column.x)).toEqual([0, 270, 696]);
    expect(layout.columns.map((column) => column.textX)).toEqual([
      14, 284, 710,
    ]);
    expect(layout.width).toBe(1410);
  });
});
