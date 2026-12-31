import { ScoreDataTypeEnum } from "@langfuse/shared";
import { expect, fn, within } from "storybook/test";

import preview from "../../../../../../../../../../.storybook/preview";
import { ScoreOutputSection } from "./ScoreOutputSection";

const meta = preview.meta({ component: ScoreOutputSection });

export const Numeric = meta.story({
  args: {
    state: {
      dataType: ScoreDataTypeEnum.NUMERIC,
      choices: [],
      shouldAllowMultipleMatches: false,
      minValue: "0",
      maxValue: "1",
    },
    onChange: fn(),
  },
});

export const Categorical = meta.story({
  args: {
    state: {
      dataType: ScoreDataTypeEnum.CATEGORICAL,
      choices: [{ label: "Positive" }, { label: "Negative" }],
      shouldAllowMultipleMatches: false,
      minValue: "",
      maxValue: "",
    },
    onChange: fn(),
  },
});

export const Boolean = meta.story({
  args: {
    state: {
      dataType: ScoreDataTypeEnum.BOOLEAN,
      choices: [],
      shouldAllowMultipleMatches: false,
      minValue: "",
      maxValue: "",
    },
    onChange: fn(),
  },
});

export const ReadOnly = meta.story({
  args: {
    state: {
      dataType: ScoreDataTypeEnum.BOOLEAN,
      choices: [],
      shouldAllowMultipleMatches: false,
      minValue: "",
      maxValue: "",
    },
    onChange: fn(),
    readOnly: true,
  },
});

export const TestEmptyCategoryPlaceholders = meta.story({
  name: "(Test) Empty category placeholders",
  args: {
    state: {
      dataType: ScoreDataTypeEnum.CATEGORICAL,
      choices: [{ label: "" }, { label: "" }],
      shouldAllowMultipleMatches: false,
      minValue: "",
      maxValue: "",
    },
    onChange: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByLabelText("Warning: Category names cannot be empty."),
    ).toHaveLength(2);
  },
});
