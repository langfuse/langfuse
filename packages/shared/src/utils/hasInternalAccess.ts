export function hasInternalAccess({
  isExperimentalFeaturesEnabled,
  email,
}: {
  isExperimentalFeaturesEnabled: boolean;
  email: string | null | undefined;
}) {
  if (isExperimentalFeaturesEnabled) return true;
  const normalizedEmail = email?.toLowerCase();
  return (
    normalizedEmail?.endsWith("@langfuse.com") === true ||
    normalizedEmail?.endsWith("@clickhouse.com") === true
  );
}
