import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../.storybook/preview";
import { Button } from "@/src/components/design-system/Button/Button";
import { DashboardBlocksAddControl } from "./DashboardBlocksAddControl";

const meta = preview.meta({ component: DashboardBlocksAddControl });

function CreationExample(
  args: ComponentProps<typeof DashboardBlocksAddControl>,
) {
  const [pending, setPending] = useState(args.capabilitiesPending);
  const [opened, setOpened] = useState("Nothing opened");
  return (
    <>
      <DashboardBlocksAddControl
        text={args.text}
        capabilitiesPending={pending}
        onAdd={() => {
          args.onAdd();
          setOpened("Add widget dialog opened");
        }}
      />
      {pending && (
        <Button text="Resolve capabilities" onClick={() => setPending(false)} />
      )}
      <output>{opened}</output>
    </>
  );
}

export const ResolveBeforeCreation = meta.story({
  name: "(Test) Resolve capabilities before creation",
  args: {
    text: "Add widget",
    capabilitiesPending: true,
    onAdd: fn(),
  },
  render: (args) => <CreationExample {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const add = canvas.getByRole("button", { name: "Add widget" });
    await expect(add).toBeDisabled();
    await userEvent.click(add);
    await expect(canvas.getByText("Nothing opened")).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Resolve capabilities" }),
    );
    await waitFor(() =>
      expect(canvas.getByRole("button", { name: "Add widget" })).toBeEnabled(),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Add widget" }));
    await expect(canvas.getByText("Add widget dialog opened")).toBeVisible();
    await expect(args.onAdd).toHaveBeenCalledTimes(1);
  },
});
