import preview from "../../../../.storybook/preview";
import { InfoHint } from "./InfoHint";

const meta = preview.meta({ component: InfoHint });

export const Default = meta.story({
  args: {
    label: "About evaluator names",
    content: "The evaluator name is also used as the score name.",
  },
});
