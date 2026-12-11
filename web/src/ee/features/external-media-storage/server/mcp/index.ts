import { prisma } from "@langfuse/shared/src/db";

import { createExternalMediaStorageService } from "@/src/ee/features/external-media-storage/server/service";
import type { McpFeatureModule } from "@/src/features/mcp/server/tools";

import {
  configureExternalMediaStorageTool,
  deleteExternalMediaStorageTool,
  getExternalMediaStorageTool,
  handleConfigureExternalMediaStorage,
  handleDeleteExternalMediaStorage,
  handleGetExternalMediaStorage,
  handleTestExternalMediaStorage,
  testExternalMediaStorageTool,
} from "./tools";

export const externalMediaStorageFeature = {
  name: "external-media-storage",
  toolset: "platform",
  description:
    "Configure S3 external media storage for the current Langfuse project",
  tools: [
    {
      definition: getExternalMediaStorageTool,
      handler: handleGetExternalMediaStorage,
    },
    {
      definition: configureExternalMediaStorageTool,
      handler: handleConfigureExternalMediaStorage,
    },
    {
      definition: deleteExternalMediaStorageTool,
      handler: handleDeleteExternalMediaStorage,
    },
    {
      definition: testExternalMediaStorageTool,
      handler: handleTestExternalMediaStorage,
    },
  ],
  // An organization-wide connection lists the tools; each call checks its
  // project again once it is known.
  // Organization keys have no projectId, so availability follows the organization.
  isEnabled: (context) =>
    context.projectId === undefined ||
    createExternalMediaStorageService(prisma).isOrganizationFeatureEnabled(
      context.orgId,
    ),
} as const satisfies McpFeatureModule;
