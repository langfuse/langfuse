import { NUMERIC_OPTION_PREFIX } from "../constants/numericOperatorPrefix";

export const parseOperatorSelectValue = (
  value: string,
): { numeric: boolean; operator: string } =>
  value.startsWith(NUMERIC_OPTION_PREFIX)
    ? { numeric: true, operator: value.slice(NUMERIC_OPTION_PREFIX.length) }
    : { numeric: false, operator: value };
