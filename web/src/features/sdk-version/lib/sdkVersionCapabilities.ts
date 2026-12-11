import { normalizeIngestionSdkName } from "@langfuse/shared";

type SdkMetadata = {
  isOtel: boolean;
  name?: string;
  version?: string;
};

export type SdkVersionInfo = {
  language: string | null;
  version: string | null;
  isOtel?: boolean;
};

const SDK_VERSION_RECHECK_MS = 30 * 86_400_000;

export const sdkVersionStorageKeys = (projectId: string) => ({
  language: `events-sdk-language:${projectId}`,
  version: `events-sdk-version:${projectId}`,
  isOtel: `events-sdk-is-otel:${projectId}`,
  checkedAt: `events-sdk-checkedAt:${projectId}`,
});

const SDK_VERSION_CAPABILITIES = {
  appRootObservations: {
    javascript: [5, 4, 0],
    python: [4, 7, 0],
  },
  experimentRunner: {
    javascript: [4, 1, 0],
    python: [3, 4, 0],
  },
  experimentLinkDeprecation: {
    javascript: [5, 10, 0],
    python: [4, 0, 0],
  },
} as const;

type SdkVersionCapability = keyof typeof SDK_VERSION_CAPABILITIES;
export type SdkVersionCapabilityStatus =
  | "supported"
  | "unsupported"
  | "unknown";

export const toSdkVersionInfo = (
  sdk: SdkMetadata | undefined,
): SdkVersionInfo | undefined =>
  sdk
    ? {
        language: sdk.isOtel ? normalizeIngestionSdkName(sdk.name) : null,
        version: sdk.isOtel ? (sdk.version?.trim() ?? null) : null,
        isOtel: sdk.isOtel,
      }
    : undefined;

export const sdkVersionNeedsRefresh = (
  checkedAt: string | null,
  now: number,
) => {
  const timestamp = Date.parse(checkedAt ?? "");
  return (
    !Number.isFinite(timestamp) || now - timestamp >= SDK_VERSION_RECHECK_MS
  );
};

// PEP 440 spells pre-releases without a separator (`4.0.0rc1`, `4.0.0.dev2`),
// while `.post` and `.rev` describe a version after the release the core
// names. A leading `+` is build metadata and never a pre-release.
const PEP440_PRERELEASE =
  /^(?:a|b|c|rc|alpha|beta|pre|preview|dev)(?:[.-]?\d+)?(?:[.+-].*)?$/i;

const isPrereleaseSuffix = (suffix: string) => {
  if (!suffix) return false;
  if (suffix.startsWith("+")) return false;
  if (suffix.startsWith("-")) return true;
  return PEP440_PRERELEASE.test(suffix.replace(/^\./, ""));
};

const parseVersionCore = (version?: string | null) => {
  const match = version
    ?.trim()
    .match(/^v?(\d+)\.(\d+)\.(\d+)((?:[-+.]?[0-9A-Za-z][0-9A-Za-z.-]*)?)$/);
  if (!match) return null;

  const parsed = match.slice(1, 4).map(Number);
  if (!parsed.every(Number.isSafeInteger)) return null;

  return {
    core: parsed,
    // `5.10.0-beta.1` and `4.0.0rc1` have not reached the `5.10.0`/`4.0.0`
    // release yet; `+build` metadata does not change the version it describes.
    prerelease: isPrereleaseSuffix(match[4] ?? ""),
  };
};

export const getSdkVersionCapabilityStatus = (
  sdk: SdkVersionInfo | undefined,
  capability: SdkVersionCapability,
): SdkVersionCapabilityStatus => {
  if (!sdk) return "unknown";

  const sdkName = normalizeIngestionSdkName(sdk.language);
  const parsed = parseVersionCore(sdk.version);
  if (!sdkName || !parsed) return "unknown";

  const minimum = SDK_VERSION_CAPABILITIES[capability][sdkName];
  for (let index = 0; index < parsed.core.length; index++) {
    if (parsed.core[index] !== minimum[index]) {
      return parsed.core[index]! > minimum[index]!
        ? "supported"
        : "unsupported";
    }
  }

  return parsed.prerelease ? "unsupported" : "supported";
};

export const getSdkVersionCapability = (
  sdk: SdkVersionInfo | undefined,
  capability: SdkVersionCapability,
): boolean => getSdkVersionCapabilityStatus(sdk, capability) === "supported";
