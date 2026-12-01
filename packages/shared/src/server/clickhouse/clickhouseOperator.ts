import {
  filterOperators,
  type FtsMatchOperator,
} from "../../interfaces/filters";

export type ClickhouseOperator =
  | (typeof filterOperators)[keyof typeof filterOperators][number]
  | "!="
  | FtsMatchOperator;
