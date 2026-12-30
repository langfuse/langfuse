import { fn } from "storybook/test";

import preview from "../../../../../../../.storybook/preview";
import { EvaluatorSetupFooterView } from "./EvaluatorSetupFooterView";

const meta = preview.meta({ component: EvaluatorSetupFooterView });

export const Default = meta.story({
  args: {
    closeLabel: "Close",
    saveLabel: "Create evaluator",
    isSaving: false,
    isSaved: false,
    saveDisabled: false,
    disabledReason: null,
    onClose: fn(),
    onSave: fn(),
  },
});

export const Editing = meta.story({
  args: {
    closeLabel: "Close",
    saveLabel: "Save changes",
    isSaving: false,
    isSaved: false,
    saveDisabled: false,
    disabledReason: null,
    onClose: fn(),
    onSave: fn(),
  },
});

export const Saved = meta.story({
  args: {
    closeLabel: "Close",
    saveLabel: "Saved",
    isSaving: false,
    isSaved: true,
    saveDisabled: true,
    disabledReason: null,
    onClose: fn(),
    onSave: fn(),
  },
});

export const Disabled = meta.story({
  args: {
    closeLabel: "Close",
    saveLabel: "Create evaluator",
    isSaving: false,
    isSaved: false,
    saveDisabled: true,
    disabledReason: "Add an evaluator name before saving.",
    onClose: fn(),
    onSave: fn(),
  },
});
