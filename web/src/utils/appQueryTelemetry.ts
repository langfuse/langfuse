const MAX_AUTH_REDIRECT_DEPTH = 4;

export function stripAppQueryParams(value: string): string {
  return stripUrl(value, 0);
}

function stripUrl(value: string, depth: number): string {
  const queryStart = value.indexOf("?");
  const fragmentStart = value.indexOf("#");
  if (queryStart < 0 || (fragmentStart >= 0 && fragmentStart < queryStart))
    return value;
  const queryEnd = fragmentStart < 0 ? value.length : fragmentStart;
  const query = value.slice(queryStart + 1, queryEnd);
  const clean = stripQuery(query, depth);
  if (clean === query) return value;
  return `${value.slice(0, queryStart)}${clean ? `?${clean}` : ""}${value.slice(queryEnd)}`;
}

/** Apps own both query keys and values; telemetry must retain neither. */
export function scrubAppQueryTelemetry<T>(value: T): T {
  return scrub(value, new WeakMap()) as T;
}

/** Replay stays off until reload after visiting an Apps surface or app query. */
export function isAppsTelemetryLocation(value: string): boolean {
  return isAppsLocation(value, 0);
}

function isAppsLocation(value: string, depth: number): boolean {
  const pathname = value.split(/[?#]/, 1)[0] ?? "";
  if (/\/project\/[^/]+\/apps(?:\/|$)/.test(pathname)) return true;
  const queryStart = value.indexOf("?");
  const fragmentStart = value.indexOf("#");
  if (queryStart < 0 || (fragmentStart >= 0 && fragmentStart < queryStart))
    return false;
  const query = value.slice(
    queryStart + 1,
    fragmentStart < 0 ? value.length : fragmentStart,
  );
  for (const [key, target] of new URLSearchParams(query)) {
    if (/^app_/i.test(key)) return true;
    if (
      isAuthRedirectKey(key) &&
      (depth >= MAX_AUTH_REDIRECT_DEPTH || isAppsLocation(target, depth + 1))
    )
      return true;
  }
  return false;
}

function isAppKey(value: string): boolean {
  const decoded = new URLSearchParams(`${value}=`).keys().next().value;
  return decoded !== undefined && /^app_/i.test(decoded);
}

function isAuthRedirectKey(key: string): boolean {
  return key === "targetPath" || key === "callbackUrl";
}

function stripQuery(query: string, depth = 0): string {
  const clean: string[] = [];
  for (const pair of query.split("&")) {
    const entry = new URLSearchParams(pair).entries().next().value;
    if (!entry) {
      clean.push(pair);
      continue;
    }
    const [key, target] = entry;
    if (/^app_/i.test(key)) continue;
    if (isAuthRedirectKey(key)) {
      // Canonical auth wrappers can carry Apps state through sign-in/onboarding.
      // Beyond the bound, omit the unresolved destination rather than recording it.
      if (depth >= MAX_AUTH_REDIRECT_DEPTH) continue;
      const cleanTarget = stripUrl(target, depth + 1);
      if (cleanTarget !== target) {
        clean.push(
          `${pair.split("=", 1)[0]}=${encodeURIComponent(cleanTarget)}`,
        );
        continue;
      }
    }
    clean.push(pair);
  }
  return clean.join("&");
}

function scrubQuery(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value === "string") return stripQuery(value);
  if (Array.isArray(value)) {
    return value
      .filter(
        (pair) =>
          !Array.isArray(pair) ||
          typeof pair[0] !== "string" ||
          !isAppKey(pair[0]),
      )
      .map((pair) => scrub(pair, seen));
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !isAppKey(key))
        .map(([key, item]) => [key, scrub(item, seen)]),
    );
  }
  return value;
}

function scrub(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value === "string") return stripAppQueryParams(value);
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (Array.isArray(value)) {
    const result: unknown[] = [];
    seen.set(value, result);
    for (const item of value) result.push(scrub(item, seen));
    return result;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return value;
  const result: Record<string, unknown> = Object.create(prototype);
  seen.set(value, result);
  for (const [key, item] of Object.entries(value)) {
    if (/^url\.query\.app_/i.test(key)) continue;
    // Heatmaps index observations by their full URL, so keys are URL-bearing too.
    const safeKey = stripAppQueryParams(key);
    const clean =
      key === "query_string" || key === "url.query"
        ? scrubQuery(item, seen)
        : scrub(item, seen);
    const previous = result[safeKey];
    const next =
      Array.isArray(previous) && Array.isArray(clean)
        ? [...previous, ...clean]
        : clean;
    Object.defineProperty(result, safeKey, {
      value: next,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return result;
}
