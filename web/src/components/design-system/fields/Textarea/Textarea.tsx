import { type ComponentProps } from "react";
import { InputControl } from "../internal/InputControl/InputControl";

type TextareaProps = Pick<
  ComponentProps<"textarea">,
  | "aria-label"
  | "disabled"
  | "onChange"
  | "onKeyDown"
  | "placeholder"
  | "value"
  | "ref"
>;

export function Textarea({ disabled, ...props }: TextareaProps) {
  return (
    <InputControl contentLayout="text" height="auto" disabled={disabled}>
      <textarea
        {...props}
        disabled={disabled}
        className="ph-no-capture placeholder:text-muted-foreground min-h-20 disabled:cursor-not-allowed"
      />
    </InputControl>
  );
}
