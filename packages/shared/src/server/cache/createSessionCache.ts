/** @internal */
export const REFRESH_MARGIN_MS = 10 * 60 * 1000;
const MAX_CACHED_SESSIONS = 10_000;
/** @internal */
export const FAILURE_BACKOFF_MS = 30 * 1000;
// Callers presign URLs that live up to 5 minutes, so a session must outlive
// them. A session closer to expiry than this is not served, even while its
// refresh is pending or backing off.
/** @internal */
export const MIN_REMAINING_MS = 6 * 60 * 1000;

/**
 * Caches one session per key. Concurrent callers share the in-flight request,
 * and a new version (e.g. the integration's updatedAt) discards the old
 * session. While a refresh is pending or after it fails, callers keep the
 * previous session if it has at least `minRemainingMs` left. After a failure,
 * no new refresh starts for `FAILURE_BACKOFF_MS` (or, when
 * `backoffWithoutValidCredentials` is `false` and no valid session remains,
 * the entry is cleared so the next caller can retry immediately).
 */
export function createSessionCache<T extends ExpiringCredentials>() {
  const entries = new Map<string, CacheEntry<T>>();

  const startRefresh = ({
    key,
    version,
    valid,
    assume,
    backoffWithoutValidCredentials,
  }: {
    key: string;
    version: string;
    valid: T | undefined;
    assume: () => Promise<T>;
    backoffWithoutValidCredentials: boolean;
  }) => {
    const inFlight = assume().then(
      (credentials) => {
        if (entries.get(key)?.inFlight === inFlight) {
          entries.set(key, { version, credentials });
        }
        return credentials;
      },
      (error: unknown) => {
        if (entries.get(key)?.inFlight === inFlight) {
          if (valid || backoffWithoutValidCredentials) {
            entries.set(key, {
              version,
              credentials: valid,
              failure: { error, retryAfter: Date.now() + FAILURE_BACKOFF_MS },
            });
          } else {
            entries.delete(key);
          }
        }
        throw error;
      },
    );
    // Callers served from the previous session do not await the refresh.
    inFlight.catch(() => {});
    return inFlight;
  };

  const store = (key: string, entry: CacheEntry<T>) => {
    entries.delete(key);
    if (entries.size >= MAX_CACHED_SESSIONS) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey !== undefined) entries.delete(oldestKey);
    }
    entries.set(key, entry);
  };

  return async (
    key: string,
    version: string,
    assume: () => Promise<T>,
    options?: {
      refreshMarginMs?: number;
      minRemainingMs?: number;
      backoffWithoutValidCredentials?: boolean;
    },
  ) => {
    const entry = entries.get(key);
    const current = entry?.version === version ? entry : undefined;
    const valid = getValidCredentials(current, options?.minRemainingMs);

    if (valid && !needsRefresh(valid, options?.refreshMarginMs)) return valid;
    if (current?.inFlight) return valid ?? current.inFlight;
    if (isBackingOff(current)) {
      if (valid) return valid;
      throw current?.failure?.error;
    }

    const inFlight = startRefresh({
      key,
      version,
      valid,
      assume,
      backoffWithoutValidCredentials:
        options?.backoffWithoutValidCredentials ?? true,
    });
    store(key, { version, credentials: valid, inFlight });
    return valid ?? inFlight;
  };
}

function needsRefresh(
  credentials: ExpiringCredentials,
  refreshMarginMs = REFRESH_MARGIN_MS,
) {
  return (
    credentials.expiration !== undefined &&
    credentials.expiration.getTime() - Date.now() < refreshMarginMs
  );
}

function isTooCloseToExpiry(
  credentials: ExpiringCredentials,
  minRemainingMs = MIN_REMAINING_MS,
) {
  return (
    credentials.expiration !== undefined &&
    credentials.expiration.getTime() - Date.now() < minRemainingMs
  );
}

function getValidCredentials<T extends ExpiringCredentials>(
  entry: CacheEntry<T> | undefined,
  minRemainingMs = MIN_REMAINING_MS,
) {
  return entry?.credentials &&
    !isTooCloseToExpiry(entry.credentials, minRemainingMs)
    ? entry.credentials
    : undefined;
}

function isBackingOff<T extends ExpiringCredentials>(
  entry: CacheEntry<T> | undefined,
) {
  return entry?.failure !== undefined && Date.now() < entry.failure.retryAfter;
}

type ExpiringCredentials = {
  expiration?: Date;
};

type CacheEntry<T extends ExpiringCredentials> = {
  version: string;
  credentials?: T;
  inFlight?: Promise<T>;
  failure?: { error: unknown; retryAfter: number };
};
