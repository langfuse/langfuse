import { secretKeyPrefix, type FilterState } from "@langfuse/shared";

/** resolveKeyFilters looks up each secret in key filters, keeping matches and already resolved masked keys as exact masked keys and counting secrets with no match */
export async function resolveKeyFilters(
  filters: FilterState,
  publicKeys: ReadonlyMap<string, string>,
  findMaskedKey: (secretKey: string) => Promise<string | null>,
): Promise<{ filters: FilterState; unmatched: number }> {
  let unmatched = 0;
  const resolve = async (value: string) => {
    if (!value.startsWith(secretKeyPrefix) || publicKeys.has(value)) {
      return value;
    }
    const masked = await findMaskedKey(value);
    if (masked === null) unmatched++;
    return masked;
  };
  const resolved = await Promise.all(
    filters.map(async (filter) => resolveKeyFilter(filter, resolve)),
  );
  return {
    filters: resolved.filter((filter) => filter !== null),
    unmatched,
  };
}

/** resolveKeyFilter swaps a key filter's secrets for their masked keys, or drops the filter when none match */
async function resolveKeyFilter(
  filter: FilterState[number],
  resolve: (value: string) => Promise<string | null>,
): Promise<FilterState[number] | null> {
  if (filter.type === "string") {
    const masked = await resolve(filter.value);
    if (masked === null) return null;
    return {
      ...filter,
      operator: exactOperator(filter.operator),
      value: masked,
    };
  }
  if (filter.type === "stringOptions") {
    const values = await Promise.all(filter.value.map(resolve));
    const matched = values.filter((value) => value !== null);
    if (matched.length === 0) return null;
    return { ...filter, value: matched };
  }
  return null;
}

/** exactOperator turns a contains match into an exact one, since a masked key only matches whole */
function exactOperator<T extends string>(operator: T): T | "=" {
  if (operator === "contains") return "=";
  return operator;
}
