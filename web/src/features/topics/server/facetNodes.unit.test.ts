import { facetNodes } from "./facetNodes";

const topic = (id: string, groupId: string | null, count: number) => ({
  id,
  versionId: id,
  runId: "run",
  name: id,
  description: "",
  count,
  groupId,
});
const label = (name: string) => ({
  id: `label:${name}`,
  name,
  description: "",
  kind: "label" as const,
  collapsedByDefault: false,
});

describe("facetNodes", () => {
  it.each([
    { grouped: true, kept: ["Negative", "Positive"] },
    { grouped: false, kept: ["angry", "happy"] },
  ])(
    "folds the topics of hidden groups into the rest, grouped=$grouped",
    ({ grouped, kept }) => {
      const nodes = facetNodes(
        {
          groups: [label("Neutral"), label("Negative"), label("Positive")],
          topics: [
            topic("plain", "label:Neutral", 900),
            topic("angry", "label:Negative", 20),
            topic("happy", "label:Positive", 10),
            topic("new", null, 50),
          ],
        },
        {
          grouped,
          maxNodes: 5,
          hiddenGroupIds: ["label:Neutral", "__other"],
        },
      );

      expect(nodes.kept.map((node) => node.name)).toEqual(kept);
      expect(nodes.folded.flatMap((node) => node.topicIds)).toEqual([
        "plain",
        "new",
      ]);
    },
  );
});
