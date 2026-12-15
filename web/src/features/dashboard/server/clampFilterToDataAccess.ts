import { type FilterState, type Plan } from "@langfuse/shared";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";

type Condition = FilterState[number];
type TimeCondition = Extract<Condition, { type: "datetime" }>;

const isTimeBound =
  (column: string, operators: TimeCondition["operator"][]) =>
  (condition: Condition): condition is TimeCondition =>
    condition.type === "datetime" &&
    condition.column === column &&
    operators.includes(condition.operator);

/**
 * The filter kept to the plan's data history on `timeColumn`: each lower bound
 * moved up to the history's start, one added when there is none, and a range
 * that ends before the history shows the history up to now, as the page's
 * note says. Bounds on other columns stay as they are.
 */
export function clampFilterToDataAccess(
  filter: FilterState,
  plan: Plan | null,
  timeColumn: string,
  now = new Date(),
): FilterState {
  const { accessFloor } = clampToDataAccessDays({ plan, now });
  if (!accessFloor) return filter;
  const isLower = isTimeBound(timeColumn, [">", ">="]);
  const isUpper = isTimeBound(timeColumn, ["<", "<="]);
  const endsBeforeHistory = filter.some(
    (condition) => isUpper(condition) && condition.value < accessFloor,
  );
  const bounded: FilterState = filter.some(isLower)
    ? filter
    : [
        ...filter,
        {
          column: timeColumn,
          type: "datetime",
          operator: ">=",
          value: accessFloor,
        },
      ];
  return bounded.map((condition) => {
    if (isLower(condition) && condition.value < accessFloor)
      return { ...condition, value: accessFloor };
    if (isUpper(condition) && endsBeforeHistory)
      return { ...condition, value: now };
    return condition;
  });
}
