import type { McpFeatureModule } from "../tools";
import { handleListProjects, listProjectsTool } from "./tools/listProjects";

export const projectsFeature = {
  name: "projects",
  toolset: "projects",
  description: "List the projects the API key can access",
  // A project-bound key has nothing to choose between.
  isEnabled: (context) => !context.projectId,
  tools: [
    {
      definition: listProjectsTool,
      handler: handleListProjects,
    },
  ],
} as const satisfies McpFeatureModule;
