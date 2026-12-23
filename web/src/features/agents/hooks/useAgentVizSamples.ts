import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

const Samples = z.array(
  z.object({
    label: z.string(),
    window: z.string().optional(),
    agents: z.array(
      z.object({
        name: z.string(),
        traces: z.number(),
        /** Fan out: the agent's colour slot, in place of its identity colour. */
        color: z.number().optional(),
      }),
    ),
    calls: z.array(
      z.object({ from: z.string(), to: z.string(), count: z.number() }),
    ),
    /** Fan out: traces per entry agent. Without it, agents nobody calls are the entries. */
    entries: z
      .array(z.object({ name: z.string(), count: z.number() }))
      .optional(),
    /** Fan out: keep `agents` in this order inside each column. */
    keepOrder: z.boolean().optional(),
    /** Fan out: fold agents below this share of the total. */
    foldBelow: z.number().optional(),
  }),
);
type AgentVizSample = z.infer<typeof Samples>[number];

const NO_SAMPLES: AgentVizSample[] = [];

/** Saved agent graphs for trying the map views on other data. Development only; the file is local and never committed. */
export function useAgentVizSamples(requested: boolean): AgentVizSample[] {
  const query = useQuery({
    queryKey: ["agents.viz-samples"],
    queryFn: async () => {
      const response = await fetch("/agent-viz-samples.local.json");
      return response.ok ? Samples.parse(await response.json()) : NO_SAMPLES;
    },
    enabled: requested && process.env.NODE_ENV === "development",
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  return query.data ?? NO_SAMPLES;
}
