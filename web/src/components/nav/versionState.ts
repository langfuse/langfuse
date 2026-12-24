import { planLabels, type Plan } from "@langfuse/shared";
import { VERSION } from "@/src/constants/VERSION";

type SelfHostedPlan = Extract<Plan, "oss" | `self-hosted:${string}`>;

export type SidebarVersionState =
  | {
      deployment: "cloud";
      /** Plan of the organization on screen; absent outside an organization. */
      plan?: Plan;
    }
  | {
      deployment: "self-hosted";
      plan: SelfHostedPlan;
      release:
        | { status: "current" }
        | {
            status: "update-available";
            updateType: "major" | "minor" | "patch";
            latestRelease: string;
          };
      migration: { status: "idle" } | { status: "in-progress"; phase: string };
    };

const selfHostedPlanLabels = {
  oss: { short: "OSS", long: "Open source" },
  "self-hosted:pro": {
    short: "Pro",
    long: planLabels["self-hosted:pro"],
  },
  "self-hosted:enterprise": {
    short: "EE",
    long: planLabels["self-hosted:enterprise"],
  },
  "self-hosted:gov": {
    short: "Gov",
    long: planLabels["self-hosted:gov"],
  },
} satisfies Record<SelfHostedPlan, { short: string; long: string }>;

/** Cloud plans whose full label does not fit next to the version. */
const cloudPlanShortLabels: Partial<Record<Plan, string>> = {
  "cloud:enterprise-trial": "ENT trial",
};

/** What the version badge and its menu show for a deployment. */
export function describeVersionState(
  state: SidebarVersionState,
  version: string = VERSION,
) {
  const selfHostedPlanLabel =
    state.deployment === "self-hosted"
      ? selfHostedPlanLabels[state.plan]
      : null;
  const backgroundMigrationStatus =
    state.deployment === "self-hosted" &&
    state.migration.status === "in-progress"
      ? state.migration.phase
      : null;
  const update =
    state.deployment === "self-hosted" &&
    state.release.status === "update-available"
      ? state.release
      : null;
  const planLabel =
    state.deployment === "cloud"
      ? state.plan &&
        (cloudPlanShortLabels[state.plan] ?? planLabels[state.plan])
      : selfHostedPlanLabel?.short;
  const versionText = planLabel ? `${version} ${planLabel}` : version;
  return {
    selfHostedPlanLabel,
    backgroundMigrationStatus,
    update,
    versionText,
  };
}

/** The dot next to the version: a running migration outranks an available update. */
export function getVersionStatusDot(
  details: ReturnType<typeof describeVersionState>,
): { label: string; tone: "major" | "minor" | "patch" | "migration" } | null {
  const { update, backgroundMigrationStatus } = details;
  if (backgroundMigrationStatus) {
    return { label: "Background migration running", tone: "migration" };
  }
  if (update) {
    return {
      label: `New ${update.updateType} version available`,
      tone: update.updateType,
    };
  }
  return null;
}
