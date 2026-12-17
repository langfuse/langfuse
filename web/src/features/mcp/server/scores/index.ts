import type { McpFeatureModule } from "../tools";
import { getScoreTool, handleGetScore } from "./tools/getScore";
import {
  getScoreConfigTool,
  handleGetScoreConfig,
} from "./tools/getScoreConfig";
import { listScoresTool, handleListScores } from "./tools/listScores";
import {
  listScoreConfigsTool,
  handleListScoreConfigs,
} from "./tools/listScoreConfigs";
import {
  createScoreConfigTool,
  handleCreateScoreConfig,
} from "./tools/createScoreConfig";
import { createScoreTool, handleCreateScore } from "./tools/createScore";
import {
  batchCreateScoresTool,
  handleBatchCreateScores,
} from "./tools/batchCreateScores";
import {
  deleteScoreConfigTool,
  handleDeleteScoreConfig,
} from "./tools/deleteScoreConfig";
import {
  updateScoreConfigTool,
  handleUpdateScoreConfig,
} from "./tools/updateScoreConfig";

export const scoresFeature = {
  name: "scores",
  toolset: "scores",
  description:
    "Read scores and manage score configurations in the current Langfuse project",
  tools: [
    {
      definition: listScoresTool,
      handler: handleListScores,
    },
    {
      definition: getScoreTool,
      handler: handleGetScore,
    },
    {
      definition: createScoreTool,
      handler: handleCreateScore,
    },
    {
      definition: batchCreateScoresTool,
      handler: handleBatchCreateScores,
    },
    {
      definition: listScoreConfigsTool,
      handler: handleListScoreConfigs,
    },
    {
      definition: getScoreConfigTool,
      handler: handleGetScoreConfig,
    },
    {
      definition: createScoreConfigTool,
      handler: handleCreateScoreConfig,
    },
    {
      definition: updateScoreConfigTool,
      handler: handleUpdateScoreConfig,
    },
    {
      definition: deleteScoreConfigTool,
      handler: handleDeleteScoreConfig,
    },
  ],
} as const satisfies McpFeatureModule;
