import { z } from "zod";
import { basicAuth, type ProjectKeys } from "../target.ts";
import { fetchWithRetry } from "../http.ts";
import type { ScoreSpec } from "./otlp.ts";

export type MetricsView =
  | "observations"
  | "scores-numeric"
  | "scores-categorical"
  | "scores-boolean";

/** Note on the keys mcp-bench creates, so it can find and prune them. */
export const BENCH_KEY_NOTE = "mcp-bench";

/** Thin client for the public REST endpoints the benchmark needs. */
export class PublicApi {
  constructor(
    private readonly baseUrl: string,
    private readonly keys: ProjectKeys,
  ) {}

  private async request<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    const res = await fetchWithRetry(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: basicAuth(this.keys),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(
        `${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`,
      );
    }
    return schema.parse(text ? JSON.parse(text) : {});
  }

  async project(): Promise<{
    id: string;
    name: string;
    metadata?: Record<string, unknown>;
  }> {
    const res = await this.request(
      "GET",
      "/api/public/projects",
      z.object({
        data: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            metadata: z.record(z.string(), z.unknown()).optional(),
          }),
        ),
      }),
    );
    const project = res.data[0];
    if (!project) throw new Error("API key resolves to no project");
    return project;
  }

  /** Projects of the organization (needs an organization API key). */
  async orgProjects(): Promise<{ id: string; name: string }[]> {
    const res = await this.request(
      "GET",
      "/api/public/organizations/projects",
      z.object({
        projects: z.array(z.object({ id: z.string(), name: z.string() })),
      }),
    );
    return res.projects;
  }

  /** Create a project in the organization (needs an organization API key). */
  async createProject(
    name: string,
    metadata: Record<string, unknown> = {},
  ): Promise<{ id: string; name: string }> {
    return this.request(
      "POST",
      "/api/public/projects",
      z.object({ id: z.string(), name: z.string() }),
      { name, metadata },
    );
  }

  /** Register the given key pair on a project (needs an organization API key). */
  async createProjectApiKey(
    projectId: string,
    keys: { publicKey: string; secretKey: string },
  ): Promise<void> {
    await this.request(
      "POST",
      `/api/public/projects/${encodeURIComponent(projectId)}/apiKeys`,
      z.unknown(),
      { note: BENCH_KEY_NOTE, ...keys },
    );
  }

  /** API keys of a project (needs an organization API key). */
  async projectApiKeys(
    projectId: string,
  ): Promise<{ id: string; note: string | null; createdAt: string }[]> {
    const res = await this.request(
      "GET",
      `/api/public/projects/${encodeURIComponent(projectId)}/apiKeys`,
      z.object({
        apiKeys: z.array(
          z.object({
            id: z.string(),
            note: z.string().nullish(),
            createdAt: z.string(),
          }),
        ),
      }),
    );
    return res.apiKeys.map((k) => ({ ...k, note: k.note ?? null }));
  }

  async deleteProjectApiKey(
    projectId: string,
    apiKeyId: string,
  ): Promise<void> {
    await this.request(
      "DELETE",
      `/api/public/projects/${encodeURIComponent(projectId)}/apiKeys/${encodeURIComponent(apiKeyId)}`,
      z.unknown(),
    );
  }

  /** Delete a project of the organization (needs an organization API key). */
  async deleteProject(projectId: string): Promise<void> {
    await this.request(
      "DELETE",
      `/api/public/projects/${encodeURIComponent(projectId)}`,
      z.unknown(),
    );
  }

  async health(): Promise<{ status: string; version?: string }> {
    return this.request(
      "GET",
      "/api/public/health",
      z.object({ status: z.string(), version: z.string().optional() }),
    );
  }

  async createScores(scores: ScoreSpec[]): Promise<void> {
    const body = scores.map((s) => ({
      id: s.id,
      traceId: s.traceId,
      ...(s.observationId ? { observationId: s.observationId } : {}),
      name: s.name,
      value: s.value,
      dataType: "NUMERIC",
      ...(s.comment ? { comment: s.comment } : {}),
      ...(s.environment ? { environment: s.environment } : {}),
      timestamp: new Date(s.timestampMs).toISOString(),
    }));
    await this.request("POST", "/api/public/scores", z.unknown(), body);
  }

  /** Experiments (dataset runs) started at or after `from`, newest first. */
  async experiments(from: Date): Promise<{ id: string; name: string }[]> {
    const res = await this.request(
      "GET",
      `/api/public/experiments?limit=100&fromStartTime=${encodeURIComponent(from.toISOString())}`,
      z.object({
        data: z.array(z.object({ id: z.string(), name: z.string() })),
      }),
    );
    return res.data;
  }

  /** GET /api/public/v2/metrics (events-table backed). Returns raw rows. */
  async metrics(query: {
    view: MetricsView;
    dimensions?: { field: string }[];
    metrics: { measure: string; aggregation: string }[];
    filters?: unknown[];
    fromTimestamp: string;
    toTimestamp: string;
  }): Promise<Record<string, unknown>[]> {
    const q = encodeURIComponent(
      JSON.stringify({ dimensions: [], filters: [], ...query }),
    );
    const res = await this.request(
      "GET",
      `/api/public/v2/metrics?query=${q}`,
      z.object({ data: z.array(z.record(z.string(), z.unknown())) }),
    );
    return res.data;
  }
}

/** Reads the numeric value of a metric column regardless of its alias format. */
export function metricValue(
  row: Record<string, unknown>,
  measure: string,
): number {
  const key =
    Object.keys(row).find((k) => k === measure) ??
    Object.keys(row).find((k) => k.endsWith(`_${measure}`)) ??
    Object.keys(row).find((k) =>
      k.toLowerCase().includes(measure.toLowerCase()),
    );
  const raw = key === undefined ? undefined : row[key];
  const n = typeof raw === "string" ? Number(raw) : (raw as number);
  return Number.isFinite(n) ? n : 0;
}
