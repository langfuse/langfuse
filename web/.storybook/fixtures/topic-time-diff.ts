import { type ComponentProps } from "react";
import { type TopicMapExplorer } from "@/src/features/topics/scatter/TopicMapExplorer";
import {
  type TopicRun,
  type TopicRunHistory,
} from "@/src/features/topics/time-diff/topic-run-diff";
import { type TopicsTimeDiffFacet } from "@/src/features/topics/time-diff/TopicsTimeDiffWorkspace";
import { storyFacet } from "./topic-story-traces";

type MapData = ComponentProps<typeof TopicMapExplorer>["data"];

const nightly = (id: string, month: number, day: number, unassigned: number) =>
  ({
    id,
    startedAt: new Date(2026, month, day, 4),
    kind: "nightly",
    unassignedCount: unassigned,
  }) satisfies TopicRun;

/** Nightly runs over two weeks, plus one online run on Dec 6. */
const timeDiffRuns: TopicRun[] = [
  nightly("run-nov-23", 10, 23, 22),
  nightly("run-nov-26", 10, 26, 21),
  nightly("run-nov-30", 10, 30, 20),
  nightly("run-dec-02", 11, 2, 19),
  nightly("run-dec-04", 11, 4, 20),
  nightly("run-dec-06", 11, 6, 18),
  {
    id: "run-dec-06-online",
    startedAt: new Date(2026, 11, 6, 16),
    kind: "online",
    unassignedCount: 24,
  },
  nightly("run-dec-07", 11, 7, 19),
];

type FixtureTopic = {
  id: string;
  name: string;
  description: string;
  /** One count per run in `timeDiffRuns`. */
  counts: number[];
  center: [number, number];
  splitFrom?: string;
};

const intentTopics: FixtureTopic[] = [
  {
    id: "order-tracking",
    name: "Order tracking",
    description: "Customers ask where their order is and when it arrives.",
    counts: [80, 78, 76, 70, 60, 50, 48, 40],
    center: [-50, -25],
  },
  {
    id: "refund-status",
    name: "Refund status questions",
    description: "Customers follow up on refunds they requested.",
    counts: [60, 62, 64, 66, 70, 72, 74, 75],
    center: [-5, -30],
  },
  {
    id: "payment-retries",
    name: "Payment retries",
    description:
      "Checkout retries a payment after an ambiguous provider result.",
    counts: [20, 22, 25, 40, 52, 60, 63, 69],
    center: [45, -25],
  },
  {
    id: "sso-sign-in-loop",
    name: "SSO sign-in loop",
    description:
      "Users returning from single sign-on land on the login page again.",
    counts: [0, 0, 0, 0, 0, 0, 9, 47],
    center: [50, 25],
  },
  {
    id: "shipping-address",
    name: "Shipping address changes",
    description: "Customers change the delivery address of an open order.",
    counts: [30, 31, 30, 29, 31, 30, 30, 31],
    center: [-45, 25],
  },
  {
    id: "damaged-deliveries",
    name: "Damaged deliveries",
    description: "Items arrive broken and customers ask for a replacement.",
    counts: [40, 42, 41, 43, 44, 30, 28, 26],
    center: [0, 25],
  },
  {
    id: "damaged-packaging-photos",
    name: "Damaged packaging photos",
    description:
      "Customers send photos of damaged packaging to support a claim.",
    counts: [0, 0, 0, 0, 0, 18, 19, 20],
    center: [12, 38],
    splitFrom: "Damaged deliveries",
  },
  {
    id: "loyalty-points",
    name: "Loyalty points",
    description: "Customers ask about their loyalty balance.",
    counts: [12, 12, 13, 12, 14, 15, 15, 15],
    center: [-25, 45],
  },
  {
    id: "gift-card-balance",
    name: "Gift card balance",
    description: "Customers check how much is left on a gift card.",
    counts: [0, 0, 0, 5, 8, 10, 11, 12],
    center: [25, 50],
  },
  {
    id: "invoice-copies",
    name: "Invoice copies",
    description: "Customers ask for a copy of an invoice.",
    counts: [25, 24, 24, 20, 14, 9, 6, 0],
    center: [-25, 0],
  },
  {
    id: "promo-code-errors",
    name: "Promo code errors",
    description: "A promo code is rejected at checkout.",
    counts: [18, 17, 16, 8, 0, 0, 0, 0],
    center: [25, 0],
  },
];

const issueTopics: FixtureTopic[] = [
  {
    id: "stale-context",
    name: "Stale product context",
    description: "Answers rely on older catalog pages.",
    counts: [30, 30, 28, 26, 22, 20, 19, 18],
    center: [-30, 0],
  },
  {
    id: "missing-handoffs",
    name: "Missing handoffs",
    description: "Requests needing a human end without a handoff.",
    counts: [10, 11, 12, 16, 20, 24, 25, 28],
    center: [30, 0],
  },
];

/** At most this many map dots and listed traces per topic, so the fixture stays small. */
const SAMPLE_SIZE = 24;

function timeDiffFacet(facetId: string, name: string, topics: FixtureTopic[]) {
  const history: TopicRunHistory = {
    runs: timeDiffRuns,
    topics: topics.map((topic) => ({
      id: topic.id,
      name: topic.name,
      description: topic.description,
      counts: Object.fromEntries(
        timeDiffRuns.map((run, index) => [run.id, topic.counts[index]]),
      ),
      ...(topic.splitFrom && { splitFrom: topic.splitFrom }),
    })),
  };
  const sampled = topics.map((topic) => ({
    topic,
    size: Math.min(SAMPLE_SIZE, Math.max(...topic.counts)),
  }));
  const rows = [
    ...sampled.flatMap(({ topic, size }) =>
      Array.from({ length: size }, (_, index) => ({
        traceId: `${topic.id}-trace-${index + 1}`,
        summary: `${topic.description} Request ${index + 1}.`,
        topicId: topic.id,
        topicName: topic.name,
        outcome: "assigned" as const,
        facetVersion: 1,
        unitStartTime: new Date(2026, 11, 7, 4, -index * 17).toISOString(),
      })),
    ),
    ...Array.from({ length: 8 }, (_, index) => ({
      traceId: `${facetId}-unassigned-${index + 1}`,
      summary: `A request that fit no topic ${index + 1}.`,
      topicId: null,
      topicName: null,
      outcome: "outlier" as const,
      facetVersion: 1,
      unitStartTime: new Date(2026, 11, 7, 4, -index * 23).toISOString(),
    })),
  ];
  const mapData = {
    points: [
      ...sampled.flatMap(({ topic, size }) =>
        Array.from({ length: size }, (_, index) => {
          const angle = index * 2.399963229728653;
          const radius = 1.5 + Math.sqrt((index + 0.5) / size) * 8;
          return {
            traceId: `${topic.id}-trace-${index + 1}`,
            summary: `${topic.description} Request ${index + 1}.`,
            unitStartTime: "2026-12-07T04:00:00.000Z",
            topicId: topic.id,
            outcome: "assigned" as const,
            x: topic.center[0] + Math.cos(angle) * radius,
            y: topic.center[1] + Math.sin(angle) * radius * 0.7,
          };
        }),
      ),
      ...Array.from({ length: 6 }, (_, index) => ({
        traceId: `${facetId}-unassigned-${index + 1}`,
        summary: `A request that fit no topic ${index + 1}.`,
        unitStartTime: "2026-12-07T04:00:00.000Z",
        topicId: null,
        outcome: "outlier" as const,
        x: -60 + index * 24,
        y: -50,
      })),
    ],
    missingSummaryCount: 0,
    unpositionedCount: 0,
  } satisfies MapData;
  return {
    facet: storyFacet(
      { facetId, name, facetVersion: 1, topics: [], map: null },
      rows,
    ),
    history,
    mapData,
    rows,
  };
}

const intent = timeDiffFacet("intent", "Intent", intentTopics);
const issues = timeDiffFacet("issues", "Issues", issueTopics);

export const timeDiffFacets: TopicsTimeDiffFacet[] = [intent, issues];
export const timeDiffRows = [...intent.rows, ...issues.rows];
