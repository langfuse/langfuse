import { expect, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { HiddenFiltersHint } from "./HiddenFiltersHint";

const meta = preview.meta({ component: HiddenFiltersHint });

export const TestListsHiddenFilters = meta.story({
  name: "(Test) Lists the filters the search bar cannot show",
  args: {
    filters: [
      {
        type: "numberObject",
        column: "metadata",
        key: "attempt",
        operator: "=",
        value: 1e21,
      },
      {
        type: "positionInTrace",
        column: "positionInTrace",
        operator: "=",
        key: "first",
      },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const trigger = canvas.getByText("+2 hidden filters");
    await userEvent.hover(trigger);
    const tooltip = await within(document.body).findByRole("tooltip");
    await expect(tooltip).toHaveTextContent(
      "Applied, but not shown in the search bar",
    );
    await expect(tooltip).toHaveTextContent("metadata.attempt = 1e+21");
    await expect(tooltip).toHaveTextContent("positionInTrace = 1st");
  },
});
