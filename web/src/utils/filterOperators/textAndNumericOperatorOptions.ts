import { operatorSelectValue } from "./operatorSelectValue";

type OperatorOption<T extends string> = { value: T; label: string };

/**
 * The text options, then the numeric ones. The numeric `=` is offered only
 * when `keepNumericEquals` (the row already is one, e.g. from a URL or the
 * API): unquoted values cannot tell `2` from `"2"`, so text equality is the
 * equality offered.
 */
export const textAndNumericOperatorOptions = <T extends string>(
  textOptions: readonly OperatorOption<T>[],
  numericOptions: readonly OperatorOption<string>[],
  keepNumericEquals: boolean,
): OperatorOption<string>[] => [
  ...textOptions,
  ...numericOptions
    .filter((option) => option.value !== "=" || keepNumericEquals)
    .map((option) => ({
      value: operatorSelectValue(true, option.value),
      label: option.value === "=" ? `${option.label} (number)` : option.label,
    })),
];
