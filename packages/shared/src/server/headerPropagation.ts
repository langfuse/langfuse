import * as opentelemetry from "@opentelemetry/api";
import type { IncomingHttpHeaders } from "http";
import { env } from "../env";
import { getProjectSize } from "./projectSize";
import {
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS,
  // oxlint-disable-next-line @repo/no-restricted-clickhouse-imports -- existing use of the legacy ClickHouse query layer
  CLICKHOUSE_ROUTE_CONTEXT_KEY,
  type ClickHouseQuerySurface,
} from "./clickhouse/queryTags";
import { extractPublicApiCallerAttribution } from "./ingestion/ingestionAttribution";
import { redactLangfuseSecretKeys } from "./auth/apiKeys";

export type LangfuseContextProps = {
  headers?: IncomingHttpHeaders;
  userId?: string;
  projectId?: string;
  apiKeyId?: string;
  clickhouse?: {
    surface: ClickHouseQuerySurface;
    route?: string;
  };
};

/**
 * Returns a new context containing baggage entries composed from
 * the supplied props (headers, userId, projectId). Existing baggage
 * entries are preserved.
 */
export const contextWithLangfuseProps = (
  props: LangfuseContextProps,
): opentelemetry.Context => {
  const ctx = opentelemetry.context.active();
  let baggage =
    opentelemetry.propagation.getBaggage(ctx) ??
    opentelemetry.propagation.createBaggage();

  if (props.clickhouse?.surface === "publicapi") {
    [
      CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.sdkName,
      CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.sdkVersion,
      CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.userAgent,
    ].forEach((key) => {
      baggage = baggage.removeEntry(key);
    });
  }

  if (props.headers) {
    (env.LANGFUSE_LOG_PROPAGATED_HEADERS as string[]).forEach((name) => {
      const value = props.headers![name];
      if (!value) return;
      const strValue = redactLangfuseSecretKeys(
        Array.isArray(value) ? JSON.stringify(value) : value,
      );
      baggage = baggage.setEntry(`langfuse.header.${name}`, {
        value: strValue,
      });
    });

    // get x-langfuse-xxx headers and add them to the span
    Object.keys(props.headers).forEach((name) => {
      if (
        name.toLowerCase().startsWith("x-langfuse") ||
        name.toLowerCase().startsWith("x_langfuse")
      ) {
        const value = props.headers![name];
        if (!value) return;
        const strValue = redactLangfuseSecretKeys(
          Array.isArray(value) ? JSON.stringify(value) : value,
        );
        baggage = baggage.setEntry(`langfuse.header.${name}`, {
          value: strValue,
        });
      }
    });

    if (props.clickhouse?.surface === "publicapi") {
      const callerAttribution = extractPublicApiCallerAttribution(
        props.headers,
      );
      if (callerAttribution.sdkName) {
        baggage = baggage.setEntry(CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.sdkName, {
          value: callerAttribution.sdkName,
        });
      }
      if (callerAttribution.sdkVersion) {
        baggage = baggage.setEntry(
          CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.sdkVersion,
          { value: callerAttribution.sdkVersion },
        );
      }
      if (callerAttribution.userAgent) {
        baggage = baggage.setEntry(
          CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.userAgent,
          {
            value: callerAttribution.userAgent,
          },
        );
      }
    }
  }
  if (props.userId) {
    baggage = baggage.setEntry("langfuse.user.id", { value: props.userId });
  }
  if (props.projectId) {
    baggage = baggage.setEntry("langfuse.project.id", {
      value: props.projectId,
    });
    baggage = baggage.setEntry("langfuse.project.size", {
      value: getProjectSize(props.projectId),
    });
  }
  if (props.apiKeyId) {
    baggage = baggage.setEntry("langfuse.api_key.id", {
      value: props.apiKeyId,
    });
  }
  if (props.clickhouse) {
    baggage = baggage.setEntry(CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.surface, {
      value: props.clickhouse.surface,
    });
    if (props.clickhouse.route?.trim()) {
      baggage = baggage.setEntry(CLICKHOUSE_QUERY_TAG_BAGGAGE_KEYS.route, {
        value: props.clickhouse.route,
      });
    }
  }

  const withBaggage = opentelemetry.propagation.setBaggage(ctx, baggage);
  const route = props.clickhouse?.route?.trim();
  return route
    ? withBaggage.setValue(CLICKHOUSE_ROUTE_CONTEXT_KEY, route)
    : withBaggage;
};
