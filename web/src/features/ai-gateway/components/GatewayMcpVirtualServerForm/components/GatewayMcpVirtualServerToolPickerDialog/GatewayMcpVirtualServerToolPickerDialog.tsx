import {
  AddServerStep,
  type AddServerStepProps,
} from "./components/AddServerStep/AddServerStep";
import {
  ChooseToolsStep,
  type ChooseToolsStepProps,
} from "./components/ChooseToolsStep/ChooseToolsStep";

export type GatewayMcpVirtualServerToolPickerDialogProps =
  | ({ step: "add-server" } & AddServerStepProps)
  | ({ step: "choose-tools" } & ChooseToolsStepProps);

export function GatewayMcpVirtualServerToolPickerDialog(
  props: GatewayMcpVirtualServerToolPickerDialogProps,
) {
  if (props.step === "add-server") {
    const { step: _step, ...addServerProps } = props;
    return <AddServerStep {...addServerProps} />;
  }
  const { step: _step, ...chooseToolsProps } = props;
  return <ChooseToolsStep {...chooseToolsProps} />;
}
