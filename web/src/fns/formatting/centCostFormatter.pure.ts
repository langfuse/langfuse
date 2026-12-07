import { usdFormatter } from "./usdFormatter.pure";

const SUB_CENT_THRESHOLD = 0.01;

/** Cent precision; a non-zero cost that would round to $0.00 reads "<$0.01". */
export const centCostFormatter = (cost: number) => {
  if (cost !== 0 && Math.abs(cost) < SUB_CENT_THRESHOLD / 2) {
    return `${cost < 0 ? "-" : ""}<${usdFormatter(SUB_CENT_THRESHOLD, 2, 2)}`;
  }

  return usdFormatter(cost, 2, 2);
};
