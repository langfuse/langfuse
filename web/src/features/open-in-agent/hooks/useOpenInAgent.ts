import useLocalStorage from "@/src/components/useLocalStorage";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  isAgentTool,
  type AgentTool,
} from "@/src/components/design-system/OpenInAgentButton/OpenInAgentButton";

const REMEMBERED_TOOL_KEY = "langfuse-open-in-agent-tool";

/** The tool this browser last opened a prompt in, and an open that records the pick and hands the tool's link to the operating system. */
export function useOpenInAgent(projectId: string, promptId: string) {
  const capture = usePostHogClientCapture();
  const [storedTool, setStoredTool] = useLocalStorage<string | null>(
    REMEMBERED_TOOL_KEY,
    null,
  );
  const rememberedTool: AgentTool | null = isAgentTool(storedTool)
    ? storedTool
    : null;
  const openInTool = (tool: AgentTool, href: string) => {
    capture("onboarding:tracing_agent_prompt_open_in_clicked", {
      projectId,
      toolName: tool,
      promptId,
      isRemembered: tool === rememberedTool,
    });
    setStoredTool(tool);
    // Also written now: the hook writes after render, and the hand-off below can replace the page first.
    try {
      localStorage.setItem(REMEMBERED_TOOL_KEY, JSON.stringify(tool));
    } catch {
      // storage is off, so the pick isn't remembered
    }
    // A tool's own link scheme, handed to the operating system; not a page in the app.
    window.open(href, "_self");
  };
  return { rememberedTool, openInTool };
}
