import type { InAppAgentBackgroundTask } from "@langfuse/shared/in-app-agent";

import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { getInAppAgentTaskLabel } from "@/src/features/in-app-agent/lib/backgroundTaskLabels";

/**
 * Tasks Halo started and has not reported yet; render only with at least one.
 * Halo reports each one in the conversation once it ends and the current turn
 * is over.
 */
export function InAppAgentBackgroundTasks({
  tasks,
}: {
  tasks: readonly InAppAgentBackgroundTask[];
}) {
  return (
    <section aria-label="Background tasks" className="pb-2">
      <ol className="flex flex-col gap-0.5">
        {tasks.map((task) => (
          <li
            key={task.id}
            className="text-muted-foreground flex items-center gap-1.5 text-xs"
          >
            <Spinner size="xs" display="inline" />
            <span className="min-w-0 truncate" title={getTaskLine(task)}>
              {getTaskLine(task)}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function getTaskLine(task: InAppAgentBackgroundTask) {
  const label =
    task.status === "working"
      ? `${getInAppAgentTaskLabel(task.toolName)} running in the background`
      : `${getInAppAgentTaskLabel(task.toolName)} ended, Halo reports it next`;
  return task.statusMessage ? `${label} · ${task.statusMessage}` : label;
}
