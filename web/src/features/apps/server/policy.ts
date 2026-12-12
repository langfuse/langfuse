export function isAppsUserAllowed({
  userId,
  cloudRegion,
  allowedUserIds,
}: {
  userId: string | null | undefined;
  cloudRegion: string | undefined;
  allowedUserIds: string | undefined;
}): boolean {
  return Boolean(
    cloudRegion &&
    userId &&
    allowedUserIds
      ?.split(",")
      .map((value) => value.trim())
      .filter(Boolean)
      .includes(userId),
  );
}

export function isSameOriginAppRequest(
  origin: string | undefined,
  productOrigin: string,
): boolean {
  return origin === productOrigin;
}
