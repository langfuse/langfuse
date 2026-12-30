import { useState, type InputHTMLAttributes, type Ref } from "react";
import { Eye, EyeOff } from "@langfuse/icons";
import { InputControl } from "../internal/InputControl/InputControl.pure";

type PasswordInputProps = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  | "aria-describedby"
  | "aria-invalid"
  | "aria-label"
  | "aria-labelledby"
  | "autoComplete"
  | "autoFocus"
  | "defaultValue"
  | "disabled"
  | "id"
  | "name"
  | "onBlur"
  | "onChange"
  | "onFocus"
  | "placeholder"
  | "readOnly"
  | "required"
  | "tabIndex"
  | "value"
> & {
  allowPasswordManager?: boolean;
  error?: boolean;
  ref?: Ref<HTMLInputElement>;
};

export function PasswordInput({
  allowPasswordManager,
  ref,
  disabled,
  error,
  ...props
}: PasswordInputProps) {
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const VisibilityIcon = isPasswordVisible ? EyeOff : Eye;

  return (
    <InputControl
      contentLayout="text"
      error={error}
      disabled={disabled}
      trailingAction={{
        label: isPasswordVisible ? "Hide password" : "Show password",
        icon: VisibilityIcon,
        pressed: isPasswordVisible,
        tabIndex: -1,
        onClick: () => setIsPasswordVisible((visible) => !visible),
      }}
    >
      <input
        {...props}
        {...(!allowPasswordManager && { "data-1p-ignore": true })}
        ref={ref}
        type={isPasswordVisible ? "text" : "password"}
        disabled={disabled}
      />
    </InputControl>
  );
}
