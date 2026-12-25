import { operatorSelectValue } from "./operatorSelectValue";

type OperatorOption<T extends string> = {
  value: T;
  label: string;
  secondaryLabel?: string;
};

/**
 * The text options, then the numeric ones. The numeric `=` (labelled
 * "… (number)") is offered only when `offerNumericEquals`: the sidebar facet
 * always offers it, the filter builder only on a row that already is one
 * (e.g. from a URL or the API).
 */
export const textAndNumericOperatorOptions = <T extends string>(
  textOptions: readonly OperatorOption<T>[],
  numericOptions: readonly OperatorOption<string>[],
  offerNumericEquals: boolean,
): OperatorOption<string>[] => [
  ...textOptions,
  ...numericOptions
    .filter((option) => option.value !== "=" || offerNumericEquals)
    .map((option) => ({
      ...option,
      value: operatorSelectValue(true, option.value),
      label: option.value === "=" ? `${option.label} (number)` : option.label,
    })),
];
