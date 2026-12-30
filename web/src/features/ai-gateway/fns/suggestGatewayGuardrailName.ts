/**
 * Next unused create-form name for a template. Case-insensitive so suggestions
 * never near-duplicate an existing guardrail.
 */
export function suggestGatewayGuardrailName(
  base: string,
  existingNames: Iterable<string>,
) {
  const taken = new Set(
    Array.from(existingNames, (name) => name.toLowerCase()),
  );
  if (!taken.has(base.toLowerCase())) return base;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${base} ${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}
