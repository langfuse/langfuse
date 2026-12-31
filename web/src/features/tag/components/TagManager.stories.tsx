import { expect, fn, within } from "storybook/test";
import preview from "@/.storybook/preview";
import TagManager from "./TagManager";

const meta = preview.meta({ component: TagManager });

export const CreateTag = meta.story({
  name: "(Test) Create a tag using its trimmed name",
  args: {
    itemName: "prompt",
    tags: ["prod", " Team Alpha "],
    allTags: ["prod", " Team Alpha ", "staging"],
    hasAccess: true,
    isLoading: false,
    mutateTags: fn(),
  },
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "prod" }));
    const body = within(canvasElement.ownerDocument.body);
    const input = await body.findByRole("combobox");

    await userEvent.type(input, " prod ");
    await expect(body.queryByText(/Create new tag/)).not.toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, " STAGING ");
    await expect(body.queryByText(/Create new tag/)).not.toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, " PROD ");
    await userEvent.click(body.getByText('Create new tag: "PROD"'));

    await userEvent.type(input, "  ");
    await expect(body.queryByText(/Create new tag/)).not.toBeInTheDocument();

    await userEvent.type(input, "Team Alpha ");
    await userEvent.click(body.getByText('Create new tag: "Team Alpha"'));
    await userEvent.keyboard("{Escape}");
    await expect(args.mutateTags).toHaveBeenCalledWith([
      "prod",
      " Team Alpha ",
      "PROD",
      "Team Alpha",
    ]);
  },
});
