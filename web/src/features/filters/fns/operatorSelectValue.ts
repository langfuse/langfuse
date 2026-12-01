import { NUMERIC_OPTION_PREFIX } from "../constants/numericOperatorPrefix";

export const operatorSelectValue = (
  numeric: boolean,
  operator: string,
): string => (numeric ? `${NUMERIC_OPTION_PREFIX}${operator}` : operator);
