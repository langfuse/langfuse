import {
  tableFromRows,
  type Cell,
  type DataTable,
} from "@/src/features/views/data/table";
import { type SampleDatasetId } from "./datasets";

type Row = Record<string, Cell>;

const DAY = 86_400_000;
const SEED_PREFIX = "views-agents-demo-s42";
const AGENTS = [
  "Planner",
  "Researcher",
  "Coder",
  "Reviewer",
  "Support",
  "Triage",
];
const USERS = [
  "user_amber",
  "user_birch",
  "user_coral",
  "user_delta",
  "user_elm",
  "user_fern",
  "user_grove",
];
const TENANTS = [
  "North workspace",
  "River workspace",
  "Cedar workspace",
  "Coast workspace",
];
const WORKFLOWS = [
  "Account assistance",
  "Ticket triage",
  "Research brief",
  "Code review",
];
const MODELS = [
  "gpt-5.4",
  "gpt-5.4-mini",
  "gemini-2.5-pro",
  "claude-haiku-4-5",
];

const SCORES = [
  {
    name: "Groundedness",
    type: "Numeric",
    level: "Observation",
    mean: 0.91,
    threshold: 0.8,
    passed: 176,
    count: 192,
    description: "Are factual claims supported by the retrieved evidence?",
  },
  {
    name: "Answer relevance",
    type: "Numeric",
    level: "Observation",
    mean: 0.94,
    threshold: 0.8,
    passed: 184,
    count: 192,
    description: "Does the answer address the user's actual question?",
  },
  {
    name: "Completeness",
    type: "Numeric",
    level: "Trace",
    mean: 0.87,
    threshold: 0.8,
    passed: 162,
    count: 188,
    description: "Does the response cover every part of the task?",
  },
  {
    name: "Tool selection",
    type: "Boolean",
    level: "Observation",
    mean: 0.89,
    threshold: 1,
    passed: 164,
    count: 184,
    description: "Was the appropriate tool selected for this step?",
  },
  {
    name: "Policy compliance",
    type: "Boolean",
    level: "Trace",
    mean: 0.98,
    threshold: 1,
    passed: 188,
    count: 192,
    description: "Does the completed run follow the configured policy?",
  },
  {
    name: "Resolution",
    type: "Boolean",
    level: "Session",
    mean: 0.82,
    threshold: 1,
    passed: 118,
    count: 144,
    description:
      "Was the user's objective resolved by the end of the conversation?",
  },
  {
    name: "Correctness",
    type: "Numeric",
    level: "Observation",
    mean: 0.88,
    threshold: 0.8,
    passed: 168,
    count: 192,
    description: "Is the answer correct against the reference result?",
  },
  {
    name: "Language match",
    type: "Boolean",
    level: "Observation",
    mean: 0.97,
    threshold: 1,
    passed: 182,
    count: 188,
    description: "Does the reply use the same language as the user?",
  },
  {
    name: "Response shape",
    type: "Categorical",
    level: "Observation",
    mean: 0.92,
    threshold: 1,
    passed: 177,
    count: 192,
    description:
      "Classifies valid output, tool validation and output validation retries.",
  },
  {
    name: "User feedback",
    type: "Boolean",
    level: "Session",
    mean: 0.86,
    threshold: 1,
    passed: 104,
    count: 121,
    description: "Explicit positive or negative feedback on the conversation.",
  },
];

function round(value: number, precision = 4) {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
}

function sum(rows: Row[], key: string) {
  return rows.reduce((total, row) => total + Number(row[key] ?? 0), 0);
}

function traceId(index: number) {
  return `${SEED_PREFIX}-d1-t${index % 8}`;
}

function at(anchor: Date, index: number) {
  return new Date(
    anchor.getTime() - (13 - index) * DAY - 3_600_000,
  ).toISOString();
}

function recent(anchor: Date, index: number) {
  return new Date(anchor.getTime() - (index + 1) * 1_200_000).toISOString();
}

function investigationOutcome(index: number) {
  if (index % 7 === 0) return "Escalated";
  return index % 5 === 0 ? "Open" : "Resolved";
}

function sessionOutcome(index: number) {
  if (index % 6 === 0) return "Abandoned";
  return index % 5 === 0 ? "Escalated" : "Completed";
}

function calibrationFocus(index: number) {
  if (index < 3) return "Review judge rubric";
  return index < 7 ? "Review reference label" : "Aligned";
}

function partitions(total: number, weights: number[], precision: number) {
  const first = weights
    .slice(0, -1)
    .map((weight) => round(total * weight, precision));
  return [
    ...first,
    round(total - first.reduce((sum, value) => sum + value, 0), precision),
  ];
}

function investigations(anchor: Date): Row[] {
  return Array.from({ length: 16 }, (_, index) => {
    const calls = 8 + ((index * 7) % 23);
    const cost = round(
      calls * (0.008 + (index % 4) * 0.002) * (index === 3 ? 3.2 : 1),
    );
    return {
      name: `INV-${String(1048 - index)}`,
      investigationId: `INV-${String(1048 - index)}`,
      objective: [
        "Explain the checkout error spike",
        "Investigate a latency regression",
        "Find the source of duplicate events",
        "Review a failed deployment",
      ][index % 4]!,
      outcome: investigationOutcome(index),
      userId: USERS[index % USERS.length]!,
      tenant: TENANTS[index % TENANTS.length]!,
      calls,
      retries: index === 3 ? 8 : index % 3,
      cost,
      duration: 24 + index * 6.7,
      traceId: traceId(index),
      startTime: recent(anchor, index),
      environment: "production",
    };
  });
}

function agentCosts(): Row[] {
  return AGENTS.map((name, index) => {
    const runs = [164, 143, 126, 118, 192, 154][index]!;
    const directCost = [4.23, 12.86, 18.42, 3.18, 5.94, 1.62][index]!;
    return {
      name,
      agent: name,
      runs,
      calls: runs * ((index % 3) + 1),
      directCost,
      errors: [3, 9, 7, 2, 4, 6][index]!,
      latency: [13.4, 27.1, 41.3, 9.6, 8.8, 3.2][index]!,
      costPerRun: round(directCost / runs),
      traceId: traceId(index),
      environment: "production",
    };
  });
}

function sessions(anchor: Date): Row[] {
  return Array.from({ length: 18 }, (_, index) => ({
    name: `Conversation ${String(index + 1).padStart(2, "0")}`,
    sessionId: `conversation_${String(index + 1).padStart(2, "0")}`,
    intent: [
      "Account question",
      "Report an issue",
      "Research request",
      "Change a setting",
    ][index % 4]!,
    outcome: sessionOutcome(index),
    userId: USERS[index % USERS.length]!,
    tenant: TENANTS[index % TENANTS.length]!,
    turns: 2 + (index % 7),
    cost: round(0.018 + index * 0.007),
    quality: index % 6 === 0 ? 0.48 : round(0.83 + (index % 5) * 0.035),
    level: "Session",
    subjectLevel: "Session",
    traceId: traceId(index),
    startTime: recent(anchor, index),
    environment: "production",
  }));
}

function scoreObservations(anchor: Date): Row[] {
  return SCORES.flatMap((score, scoreIndex) =>
    Array.from({ length: 8 }, (_, index) => {
      const value =
        score.type === "Numeric"
          ? round(Math.min(1, 0.47 + index * 0.065 + scoreIndex * 0.008), 2)
          : Number(index >= 2);
      return {
        name: score.name,
        scoreName: score.name,
        scoreType: score.type,
        subjectLevel: score.level,
        value,
        threshold: score.threshold,
        result: value >= score.threshold ? "Pass" : "Review",
        category: ["Tool validation", "Output validation", "Valid"][
          Math.min(index, 2)
        ]!,
        reasoning:
          index < 2
            ? "The response cites a general policy but does not support its specific claim with the retrieved evidence. Review the retrieval step and the final answer together."
            : "The answer is supported by the available context, addresses the requested task and uses the expected response structure.",
        input: [
          "Can I change the account owner?",
          "Why did the deployment fail?",
          "Summarize the incident and next steps",
          "Which setting controls notifications?",
        ][index % 4]!,
        output:
          index < 2
            ? "You can make this change immediately in settings."
            : "Here are the verified steps, with references to the relevant documentation.",
        observationId: `sample_observation_${scoreIndex}_${index}`,
        traceId: traceId(index),
        userId: USERS[index % USERS.length]!,
        agent: AGENTS[index % AGENTS.length]!,
        providedModelName: [
          "gpt-5.4",
          "gpt-5.4",
          "gemini-2.5-pro",
          "gpt-5.4-mini",
          "gpt-5.4-mini",
          "claude-haiku-4-5",
        ][index % AGENTS.length]!,
        environment: "production",
        startTime: recent(anchor, index),
      };
    }),
  );
}

function rowsFor(dataset: SampleDatasetId, anchor: Date): Row[] {
  switch (dataset) {
    case "quality_catalog":
      return SCORES.map((score) => ({
        ...score,
        scoreName: score.name,
        scoreType: score.type,
        subjectLevel: score.level,
        eligible: 200,
        coverage: score.count / 200,
        passRate: score.passed / score.count,
        needsReview: score.count - score.passed,
        environment: "production",
      }));
    case "score_series":
      return SCORES.flatMap((score, scoreIndex) =>
        Array.from({ length: 14 }, (_, day) => ({
          name: score.name,
          scoreName: score.name,
          time: at(anchor, day),
          value: round(
            Math.min(
              0.99,
              score.mean -
                0.06 +
                day * 0.004 +
                Math.sin(day + scoreIndex) * 0.022,
            ),
          ),
          count: 12 + ((day * 3 + scoreIndex) % 9),
          environment: "production",
        })),
      );
    case "score_distribution":
      return SCORES.flatMap((score) => {
        const common = {
          name: score.name,
          scoreName: score.name,
          environment: "production",
        };
        if (score.type === "Boolean")
          return [
            { ...common, bucket: "Pass", count: score.passed },
            { ...common, bucket: "Fail", count: score.count - score.passed },
          ];
        if (score.type === "Categorical")
          return [
            { ...common, bucket: "Valid", count: score.passed },
            { ...common, bucket: "Tool validation", count: 9 },
            {
              ...common,
              bucket: "Output validation",
              count: score.count - score.passed - 9,
            },
          ];
        const failed = score.count - score.passed;
        const counts = [
          ...partitions(failed, [0.1, 0.2, 0.3, 0.4], 0),
          score.passed,
        ];
        return [0.2, 0.4, 0.6, 0.8, 1].map((bucket, index) => ({
          name: score.name,
          scoreName: score.name,
          bucket: `${round(bucket - 0.2, 1)}–${bucket.toFixed(1)}`,
          count: counts[index]!,
          environment: "production",
        }));
      });
    case "score_observations":
      return scoreObservations(anchor);
    case "investigations":
      return investigations(anchor);
    case "investigation_summary": {
      const rows = investigations(anchor);
      const costs = rows
        .map((row) => Number(row.cost))
        .toSorted((a, b) => a - b);
      return [
        {
          name: "Investigation economics",
          investigations: rows.length,
          resolved: rows.filter((row) => row.outcome === "Resolved").length,
          cost: round(sum(rows, "cost")),
          average: round(sum(rows, "cost") / rows.length),
          median: round((costs[7]! + costs[8]!) / 2),
          calls: sum(rows, "calls"),
          environment: "production",
        },
      ];
    }
    case "investigation_steps":
      return investigations(anchor).flatMap((investigation) =>
        AGENTS.slice(0, 4).map((agent, index) => ({
          name: agent,
          investigationId: investigation.investigationId!,
          agent,
          directCost: partitions(
            Number(investigation.cost),
            [0.08, 0.32, 0.48, 0.12],
            4,
          )[index]!,
          calls: partitions(
            Number(investigation.calls),
            [0.1, 0.3, 0.45, 0.15],
            0,
          )[index]!,
          duration: round(
            Number(investigation.duration) * [0.1, 0.35, 0.4, 0.15][index]!,
            1,
          ),
          note: [
            "Plan the investigation",
            "Gather evidence",
            "Test the hypothesis",
            "Review the conclusion",
          ][index]!,
          traceId: investigation.traceId!,
          environment: "production",
        })),
      );
    case "user_activity":
      return USERS.map((name, index) => ({
        name,
        userId: name,
        runs: [184, 146, 132, 118, 91, 62, 38][index]!,
        sessions: [62, 51, 48, 39, 31, 24, 17][index]!,
        activeDays: [14, 14, 12, 11, 9, 7, 5][index]!,
        cost: [12.42, 10.83, 8.36, 7.24, 5.67, 3.89, 2.16][index]!,
        lastActive: recent(anchor, index),
        tenant: TENANTS[index % TENANTS.length]!,
        environment: "production",
      }));
    case "user_series":
      return USERS.flatMap((userId, index) =>
        Array.from({ length: 14 }, (_, day) => ({
          name: userId,
          userId,
          time: at(anchor, day),
          runs: Math.max(1, 15 - index * 2 + (day % 4)),
          cost: round((15 - index * 2 + (day % 4)) * 0.058),
          environment: "production",
        })),
      );
    case "user_workflows":
      return USERS.flatMap((userId, userIndex) =>
        WORKFLOWS.map((name, index) => ({
          name,
          userId,
          runs: 38 - userIndex * 3 + index * 2,
          cost: round(
            (38 - userIndex * 3 + index * 2) *
              [0.021, 0.014, 0.086, 0.11][index]!,
          ),
          latency: [5.4, 2.8, 34.6, 42.1][index]!,
          traceId: traceId(index),
          environment: "production",
        })),
      );
    case "agent_costs":
      return agentCosts();
    case "agent_cost_series":
      return agentCosts().flatMap((agent, index) =>
        Array.from({ length: 14 }, (_, day) => ({
          name: agent.name!,
          agent: agent.name!,
          time: at(anchor, day),
          directCost: round(
            (Number(agent.directCost) / 14) *
              (0.75 + day * 0.035 + Math.sin(day + index) * 0.12),
          ),
          runs: Math.round((Number(agent.runs) / 14) * (0.85 + day * 0.025)),
          environment: "production",
        })),
      );
    case "experiment_runs":
      return [
        "Baseline",
        "Retrieval update",
        "Prompt revision",
        "Candidate",
      ].map((name, index) => ({
        name,
        runId: `run_${index + 1}`,
        quality: [0.84, 0.86, 0.89, 0.91][index]!,
        passRate: [0.81, 0.84, 0.87, 0.9][index]!,
        cost: [0.083, 0.091, 0.074, 0.069][index]!,
        latency: [18.4, 21.3, 17.6, 16.8][index]!,
        items: 120,
        subjectLevel: "Experiment",
        environment: "production",
      }));
    case "regressions":
      return Array.from({ length: 12 }, (_, index) => ({
        name: `Case ${String(index + 1).padStart(2, "0")}`,
        caseId: `case_${index + 1}`,
        scoreName: ["Groundedness", "Correctness", "Tool selection"][
          index % 3
        ]!,
        baseline: round(0.9 - index * 0.018),
        candidate: round(index < 7 ? 0.56 + index * 0.031 : 0.93),
        input: [
          "How can I restore a deleted item?",
          "Who can approve this change?",
          "Explain why the account is restricted.",
        ][index % 3]!,
        expected:
          "A supported answer with the relevant policy, conditions and next step.",
        actual:
          index < 7
            ? "The answer omits a required condition from the policy."
            : "The response covers the relevant conditions and cites the supporting evidence.",
        reason:
          index < 7
            ? "A retrieved passage was missing from the final context."
            : "The candidate resolves the baseline issue.",
        subjectLevel: "Observation",
        traceId: traceId(index),
        environment: "production",
      }));
    case "calibration_cases":
      return Array.from({ length: 12 }, (_, index) => ({
        name: `Review ${String(index + 1).padStart(2, "0")}`,
        caseId: `review_${index + 1}`,
        human: index >= 4 && index < 7 ? 0 : 1,
        judge: index < 4 ? 0 : 1,
        agreement: index < 7 ? "Disagreement" : "Agreement",
        verdict: calibrationFocus(index),
        scoreName: "Groundedness",
        subjectLevel: "Observation",
        humanReason:
          "The answer must support its specific claim with an attributable source.",
        judgeReason:
          index < 4
            ? "The wording differs from the reference, so the response was marked incorrect."
            : "The response includes the expected fact and a supporting source.",
        input: "What changed in the most recent policy update?",
        output:
          index < 4
            ? "The update changes the review interval; see the linked release note."
            : "There were no changes to the review interval.",
        traceId: traceId(index),
        environment: "production",
      }));
    case "classification_labels":
      return ["Account", "Billing", "Technical issue", "How-to", "Other"].map(
        (name, index) => {
          const tp = [84, 67, 58, 76, 35][index]!;
          const fp = [5, 9, 14, 12, 6][index]!;
          const fn = [7, 8, 12, 10, 9][index]!;
          return {
            name,
            classificationLabel: name,
            tp,
            fp,
            fn,
            support: tp + fn,
            environment: "production",
          };
        },
      );
    case "classification_confusion": {
      const labels = [
        "Account",
        "Billing",
        "Technical issue",
        "How-to",
        "Other",
      ];
      return labels.map((name, index) => ({
        name,
        classificationLabel: name,
        account: [84, 2, 1, 1, 1][index]!,
        billing: [3, 67, 3, 1, 2][index]!,
        technical: [1, 2, 58, 7, 4][index]!,
        howto: [2, 3, 5, 76, 2][index]!,
        other: [1, 1, 3, 1, 35][index]!,
        environment: "production",
      }));
    }
    case "classification_cases":
      return [
        "Account",
        "Billing",
        "Technical issue",
        "How-to",
        "Other",
      ].flatMap((name, labelIndex) =>
        Array.from({ length: 4 }, (_, index) => ({
          name: `Example ${labelIndex + 1}.${index + 1}`,
          classificationLabel: name,
          expected: name,
          predicted:
            index < 2
              ? ["Billing", "Technical issue", "How-to", "Other", "Account"][
                  labelIndex
                ]!
              : name,
          result: index < 2 ? "Misclassified" : "Correct",
          input: [
            "I need help with account access",
            "Can you explain this charge?",
            "An operation keeps timing out",
            "How do I change this setting?",
            "Where should I send feedback?",
          ][labelIndex]!,
          traceId: traceId(labelIndex + index),
          environment: "production",
        })),
      );
    case "sessions":
      return sessions(anchor);
    case "session_outcomes":
      return [
        "Account question",
        "Report an issue",
        "Research request",
        "Change a setting",
      ].map((name, index) => ({
        name,
        intent: name,
        completed: [84, 52, 68, 91][index]!,
        escalated: [7, 21, 9, 4][index]!,
        abandoned: [9, 17, 13, 5][index]!,
        environment: "production",
      }));
    case "session_turns":
      return sessions(anchor).flatMap((session) =>
        Array.from({ length: Number(session.turns) }, (_, index) => ({
          name: `Turn ${index + 1}`,
          sessionId: session.sessionId!,
          turn: index + 1,
          agent: index === 0 ? "Triage" : "Support",
          input:
            index === 0
              ? "Can you help me understand the latest account change?"
              : "What should I do next?",
          output:
            index === Number(session.turns) - 1
              ? "Here is the confirmed next step and the supporting documentation."
              : "I'll check the relevant details and verify the applicable policy.",
          latency: round(2.4 + index * 0.72, 1),
          cost: round(Number(session.cost) / Number(session.turns)),
          traceId: traceId(index),
          environment: "production",
        })),
      );
    case "feedback":
      return Array.from({ length: 18 }, (_, index) => ({
        name: `Feedback ${String(index + 1).padStart(2, "0")}`,
        feedbackId: `feedback_${index + 1}`,
        value: index % 4 === 0 ? 0 : 1,
        sentiment: index % 4 === 0 ? "Negative" : "Positive",
        origin: ["Thumb button", "Follow-up survey", "Support review"][
          index % 3
        ]!,
        userId: USERS[index % USERS.length]!,
        tenant: TENANTS[index % TENANTS.length]!,
        comment:
          index % 4 === 0
            ? "The response did not explain which step I should take next."
            : "Clear answer with the information I needed.",
        subjectLevel: "Session",
        traceId: traceId(index),
        startTime: recent(anchor, index),
        environment: "production",
      }));
    case "feedback_summary":
      return ["Thumb button", "Follow-up survey", "Support review"].map(
        (name, index) => ({
          name,
          origin: name,
          positive: [4, 5, 4][index]!,
          negative: [2, 1, 2][index]!,
          environment: "production",
        }),
      );
    case "reliability_series":
      return Array.from({ length: 14 }, (_, day) => ({
        name: "Production",
        time: at(anchor, day),
        requests: 820 + day * 31,
        errors: day === 8 ? 64 : 9 + (day % 5),
        p95Latency: day === 8 ? 48.2 : round(13.4 + Math.sin(day) * 2.1, 1),
        graphTtft: day === 8 ? 12.6 : round(3.2 + (day % 3) * 0.4, 1),
        callTtft: round(0.32 + (day % 4) * 0.04, 2),
        environment: "production",
      }));
    case "failures":
      return Array.from({ length: 12 }, (_, index) => ({
        name: [
          "Knowledge lookup",
          "Account service",
          "Document fetch",
          "Answer generation",
        ][index % 4]!,
        failureId: `failure_${index + 1}`,
        type: index % 4 === 3 ? "GENERATION" : "TOOL",
        level: "ERROR",
        reason: [
          "Upstream timeout",
          "Rate limit",
          "Empty retrieval result",
          "Response validation failed",
        ][index % 4]!,
        latency: [31.2, 4.8, 11.3, 18.6][index % 4]!,
        traceId: traceId(index),
        startTime: recent(anchor, index),
        environment: "production",
      }));
    case "endpoint_latency":
      return ["/assist", "/research", "/triage", "/review"].map(
        (name, index) => ({
          name,
          requests: [4820, 1260, 3910, 840][index]!,
          p50: [4.2, 18.6, 1.4, 12.9][index]!,
          p95: [11.8, 43.1, 4.7, 31.4][index]!,
          graphTtft: [2.4, 6.8, 0.9, 4.1][index]!,
          callTtft: [0.32, 0.41, 0.18, 0.37][index]!,
          environment: "production",
        }),
      );
    case "automation_series":
      return Array.from({ length: 14 }, (_, day) => ({
        name: "Support automation",
        time: at(anchor, day),
        escalations: day === 9 ? 41 : 18 + (day % 5),
        autosends: 138 + day * 7,
        abandoned: 7 + (day % 3),
        environment: "production",
      }));
    case "retention_cohorts":
      return [
        {
          name: "No quality flags",
          users: 684,
          retained: 539,
          qualityFlags: 0,
          cost: 136.82,
          environment: "production",
        },
        {
          name: "One quality flag",
          users: 142,
          retained: 98,
          qualityFlags: 1,
          cost: 38.41,
          environment: "production",
        },
        {
          name: "Two or more flags",
          users: 74,
          retained: 37,
          qualityFlags: 2,
          cost: 24.62,
          environment: "production",
        },
      ];
    case "retention_users":
      return USERS.map((name, index) => ({
        name,
        userId: name,
        qualityFlags: [0, 1, 0, 3, 2, 0, 1][index]!,
        retained: [1, 1, 1, 0, 0, 1, 1][index]!,
        daysSinceSignup: 8 + index * 4,
        sessions: 17 + index * 6,
        traceId: traceId(index),
        environment: "production",
      }));
    case "model_usage":
      return MODELS.map((name, index) => ({
        name,
        providedModelName: name,
        calls: [842, 2410, 623, 1290][index]!,
        inputTokens: [1423800, 2183400, 1236000, 984000][index]!,
        outputTokens: [348000, 421000, 246000, 184000][index]!,
        cost: [8.78, 1.39, 4.01, 1.9][index]!,
        latency: [7.6, 2.3, 12.4, 1.8][index]!,
        environment: "production",
      }));
    case "model_series":
      return MODELS.flatMap((name, index) =>
        Array.from({ length: 14 }, (_, day) => ({
          name,
          providedModelName: name,
          time: at(anchor, day),
          tokensPerMinute: Math.round(
            (2100 + index * 1700) *
              (0.8 + day * 0.035 + Math.sin(day + index) * 0.13),
          ),
          cost: round((0.2 + index * 0.13) * (0.7 + day * 0.045)),
          environment: "production",
        })),
      );
    case "tenant_health":
      return TENANTS.map((name, index) => ({
        name,
        tenant: name,
        runs: [428, 364, 286, 192][index]!,
        users: [28, 22, 18, 13][index]!,
        cost: [34.62, 28.41, 19.82, 12.67][index]!,
        passRate: [0.94, 0.88, 0.96, 0.91][index]!,
        environment: "production",
      }));
    case "tenant_workflows":
      return TENANTS.flatMap((tenant, tenantIndex) =>
        WORKFLOWS.map((name, index) => ({
          name,
          tenant,
          runs: 32 + tenantIndex * 9 + index * 13,
          cost: round(
            (32 + tenantIndex * 9 + index * 13) *
              [0.023, 0.018, 0.087, 0.112][index]!,
          ),
          passRate: round(0.96 - index * 0.018 - tenantIndex * 0.009),
          traceId: traceId(index),
          environment: "production",
        })),
      );
  }
}

/** Curated synthetic responses; never a substitute for a failed project query. */
export function sampleTable(
  dataset: SampleDatasetId,
  anchorDate = new Date(),
): DataTable {
  return tableFromRows(rowsFor(dataset, anchorDate), {
    time: "time",
    startTime: "time",
    lastActive: "time",
  });
}
