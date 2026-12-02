import { type ComponentProps, type InputHTMLAttributes, type Ref } from "react";
import { cva } from "class-variance-authority";
import { InputControl } from "../internal/InputControl/InputControl";

const inputVariants = cva(
  "placeholder:text-muted-foreground disabled:cursor-not-allowed",
  {
    variants: {
      mono: {
        true: "font-mono text-xs",
        false: "text-sm",
      },
      noCapture: {
        true: "ph-no-capture",
        false: null,
      },
      valuePrefixed: {
        true: "h-full min-w-0 flex-1 border-0 bg-transparent p-0 shadow-none outline-hidden focus:ring-0",
        false: null,
      },
      layout: {
        block: null,
        inline: "field-sizing-content",
      },
    },
    defaultVariants: {
      mono: false,
    },
  },
);

const valuePrefixControlVariants = cva(
  "flex min-w-0 cursor-text items-center overflow-hidden px-3",
  {
    variants: {
      standalone: {
        true: null,
        false: null,
      },
      error: {
        true: null,
        false: null,
      },
    },
    defaultVariants: {
      error: false,
    },
    compoundVariants: [
      {
        standalone: true,
        error: false,
        className:
          "focus-within:border-foreground/40 focus-within:ring-foreground/10 focus-within:ring-3",
      },
      {
        standalone: true,
        error: true,
        className: "focus-within:ring-destructive/40 focus-within:ring-3",
      },
    ],
  },
);

type InputProps = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  | "aria-describedby"
  | "aria-controls"
  | "aria-expanded"
  | "aria-activedescendant"
  | "aria-invalid"
  | "aria-label"
  | "aria-labelledby"
  | "autoComplete"
  | "autoFocus"
  | "defaultValue"
  | "disabled"
  | "id"
  | "inputMode"
  | "maxLength"
  | "max"
  | "min"
  | "minLength"
  | "name"
  | "onBlur"
  | "onChange"
  | "onFocus"
  | "onKeyDown"
  | "placeholder"
  | "readOnly"
  | "required"
  | "role"
  | "step"
  | "tabIndex"
  | "type"
  | "value"
> & {
  allowPasswordManager?: boolean;
  error?: boolean;
  /** Monospace text one type step smaller, for typed filter and query values. */
  mono?: boolean;
  /** Keeps the input out of session replay. */
  noCapture?: boolean;
  /** Shaded label and/or decorative icon before the editable value. */
  prefix?: ComponentProps<typeof InputControl>["prefix"];
  /** Uneditable text displayed as part of the value, e.g. https://. */
  valuePrefix?: string;
  /**
   * `inline` sits within a sentence and grows and shrinks with its value;
   * place it in a `w-fit` container.
   */
  layout?: "block" | "inline";
  ref?: Ref<HTMLInputElement>;
};

export function Input({
  allowPasswordManager,
  error,
  layout = "block",
  mono,
  noCapture,
  prefix,
  valuePrefix,
  ref,
  disabled,
  ...props
}: InputProps) {
  if (valuePrefix === undefined) {
    return (
      <InputControl
        contentLayout="text"
        error={error}
        disabled={disabled}
        mono={mono}
        prefix={prefix}
      >
        <input
          {...props}
          className={inputVariants({
            valuePrefixed: false,
            layout,
            mono,
            noCapture,
          })}
          {...(!allowPasswordManager && { "data-1p-ignore": true })}
          ref={ref}
          disabled={disabled}
        />
      </InputControl>
    );
  }

  return (
    <InputControl
      contentLayout="none"
      error={error}
      disabled={disabled}
      mono={mono}
      prefix={prefix}
    >
      <div
        className={valuePrefixControlVariants({ error, standalone: !prefix })}
        onMouseDown={(event) => {
          const input = event.currentTarget.querySelector("input");
          if (event.target === input) return;
          event.preventDefault();
          input?.focus();
        }}
      >
        <span className="text-foreground-secondary shrink-0 pr-0.5">
          {valuePrefix}
        </span>
        <input
          {...props}
          className={inputVariants({
            valuePrefixed: true,
            layout,
            mono,
            noCapture,
          })}
          {...(!allowPasswordManager && { "data-1p-ignore": true })}
          ref={ref}
          disabled={disabled}
        />
      </div>
    </InputControl>
  );
}
