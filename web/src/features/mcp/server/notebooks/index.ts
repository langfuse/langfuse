import type { McpFeatureModule } from "../tools";
import { haloUser, notebookTools } from "./tools/notebookTools";

export const notebooksFeature = {
  name: "notebooks",
  description: "Author and publish Halo notebooks.",
  isEnabled: (context) => Boolean(haloUser(context)),
  tools: notebookTools,
} as const satisfies McpFeatureModule;
