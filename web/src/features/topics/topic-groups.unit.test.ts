import { type Facet } from "./facet-topics";
import { type TopicDisplay } from "./prepare-topic-display";
import { prepareTopicGroups, type TopicGroup } from "./topic-groups";

const label = (name: string, labelColor?: TopicGroup["labelColor"]) =>
  ({
    id: `label:${name}`,
    name,
    description: "",
    kind: "label",
    collapsedByDefault: false,
    labelColor,
  }) satisfies TopicGroup;

const prepare = (
  groups: TopicGroup[],
  view?: Parameters<typeof prepareTopicGroups>[2],
) => {
  const topics = groups.map((group, index) => ({
    id: `topic-${index}`,
    groupId: group.id,
    count: 1,
  }));
  return prepareTopicGroups(
    { groups, topics } as unknown as Pick<Facet, "groups" | "topics">,
    topics as unknown as TopicDisplay[],
    view,
  );
};

describe("prepareTopicGroups", () => {
  it("gives a label its picked color and the others automatic colors that avoid it", () => {
    const prepared = prepare([label("Negative"), label("Positive", "violet")]);
    expect(prepared.map((group) => [group.name, group.badgeColor])).toEqual([
      ["Negative", "blue"],
      ["Positive", "violet"],
    ]);
    expect(prepared[1].topics[0].color).toBe(prepared[1].color);
  });

  it("cycles three hues on the treemap, each run starting one hue later, and six on the scatter", () => {
    const groups = Array.from({ length: 7 }, (_, index) => label(`${index}`));
    expect(prepare(groups).map((group) => group.badgeColor)).toEqual([
      "violet",
      "blue",
      "amber",
      "blue",
      "amber",
      "violet",
      "amber",
    ]);
    expect(prepare(groups, "scatter").map((group) => group.badgeColor)).toEqual(
      ["violet", "blue", "amber", "pink", "green", "teal", "violet"],
    );
  });

  it("keeps unpicked treemap groups distinct when picks leave one treemap hue", () => {
    const prepared = prepare([
      label("A", "violet"),
      label("B", "blue"),
      label("C"),
      label("D"),
      label("E"),
    ]);
    expect(prepared.map((group) => group.badgeColor)).toEqual([
      "violet",
      "blue",
      "amber",
      "pink",
      "green",
    ]);
  });
});
