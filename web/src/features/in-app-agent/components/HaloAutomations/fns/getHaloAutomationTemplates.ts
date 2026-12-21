export type HaloAutomationTemplate = {
  id: string;
  name: string;
  description: string;
  triggers: readonly string[];
  instruction: string;
};

const HALO_AUTOMATION_TEMPLATES: readonly HaloAutomationTemplate[] = [
  {
    id: "daily-error-digest",
    name: "Daily error digest",
    description:
      "Summarize error traces from the past 24 hours, group recurring failures, and highlight new issues.",
    triggers: ["0 9 * * *"],
    instruction:
      "Review all error traces from the last 24 hours. Group failures by root cause and trace name, highlight any new error patterns compared to the previous week, and include example trace IDs for the top issues.",
  },
  {
    id: "weekly-cost-latency-report",
    name: "Weekly cost and latency report",
    description:
      "Track model spend, token usage, and p95 latency trends over the past 7 days and flag spikes.",
    triggers: ["0 9 * * 1"],
    instruction:
      "Analyze total LLM cost, token volume, and p95 latency over the past 7 days broken down by model and trace name. Compare against the prior 7-day window and call out the biggest drivers of cost or latency increases.",
  },
  {
    id: "daily-score-regression-check",
    name: "Daily score regression check",
    description:
      "Inspect evaluation scores from the last 24 hours and report significant drops by trace name or prompt.",
    triggers: ["0 9 * * *"],
    instruction:
      "Check evaluation score averages and pass rates over the last 24 hours compared to the 7-day baseline. Surface any score dimensions, trace names, or prompt versions with a meaningful drop and cite representative low-scoring traces.",
  },
  {
    id: "weekly-prompt-performance",
    name: "Weekly prompt performance review",
    description:
      "Compare active prompt versions on latency, error rate, and evaluation scores across the past week.",
    triggers: ["0 15 * * 5"],
    instruction:
      "Compare active prompt versions used over the last 7 days by request volume, error rate, median and p95 latency, cost per trace, and evaluation scores. Summarize which versions improved or regressed.",
  },
  {
    id: "hourly-incident-watch",
    name: "Hourly incident watch",
    description:
      "Check the last hour of traces for sudden error-rate spikes or latency anomalies outside normal baselines.",
    triggers: ["0 * * * *"],
    instruction:
      "Inspect traces from the last hour and compare error rate and p95 latency against the trailing 24-hour baseline. If there are no anomalies, report that everything looks healthy; otherwise list affected trace names and sample failing trace IDs.",
  },
];

export function getHaloAutomationTemplates(): readonly HaloAutomationTemplate[] {
  return HALO_AUTOMATION_TEMPLATES;
}
