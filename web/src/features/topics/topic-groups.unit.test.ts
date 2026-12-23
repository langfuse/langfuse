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

describe("prepareTopicGroups", () => {
  it("gives a label its picked color and the others automatic colors that avoid it", () => {
    const groups = [label("Negative"), label("Positive", "violet")];
    const topics = groups.map((group, index) => ({
      id: `topic-${index}`,
      groupId: group.id,
      count: 1,
    }));
    const prepared = prepareTopicGroups(
      { groups, topics } as unknown as Pick<Facet, "groups" | "topics">,
      topics as unknown as TopicDisplay[],
    );
    expect(prepared.map((group) => [group.name, group.badgeColor])).toEqual([
      ["Negative", "blue"],
      ["Positive", "violet"],
    ]);
    expect(prepared[1].topics[0].color).toBe(prepared[1].color);
  });
});
