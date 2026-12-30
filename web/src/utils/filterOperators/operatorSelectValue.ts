import { NUMERIC_OPTION_PREFIX } from "./numericOperatorPrefix";

export const operatorSelectValue = (
  numeric: boolean,
  operator: string,
): string => (numeric ? `${NUMERIC_OPTION_PREFIX}${operator}` : operator);
