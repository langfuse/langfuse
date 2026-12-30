import { useCallback } from "react";
import { useRouter } from "next/router";
import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import { assertUnreachable } from "@/src/utils/types";
import { type ReportPeekTarget } from "../components/ReportDocument/ReportDocument";

export type ReportPeekType = ReportPeekTarget["kind"];

const REPORT_PEEK_QUERY_PARAMS = [
  "peekType",
  "traceId",
  "observation",
  "display",
  "timestamp",
  "view",
] as const;

export const REPORT_PEEK_STRIP_PARAMS = [
  "peek",
  "peekView",
  "aggregation",
  "sessionPeek",
  ...REPORT_PEEK_QUERY_PARAMS,
] as const;

function parseReportPeekType(value: unknown): ReportPeekType | undefined {
  if (value === "trace" || value === "observation" || value === "session") {
    return value;
  }
  return undefined;
}

export function useReportEntityPeek({
  projectId,
  isV4,
}: {
  projectId: string;
  isV4: boolean;
}) {
  const router = useRouter();
  const peekType = parseReportPeekType(router.query.peekType);
  const encodedProjectId = encodeURIComponent(projectId);

  const expandConfig = ((): {
    basePath: string;
    pathParam?: string;
    reader?: "trace" | "observation";
  } => {
    if (peekType === "observation") {
      return {
        basePath: `/project/${encodedProjectId}/traces`,
        pathParam: "traceId",
        reader: "observation",
      };
    }
    if (peekType === "session") {
      return {
        basePath: `/project/${encodedProjectId}/sessions`,
      };
    }
    return {
      basePath: `/project/${encodedProjectId}/traces`,
      reader: "trace",
    };
  })();

  const navigation = usePeekNavigation({
    tableName: "report-entity-links",
    isV4,
    queryParams: [...REPORT_PEEK_QUERY_PARAMS],
    expandConfig,
  });

  const openPeekEntity = useCallback(
    (target: ReportPeekTarget) => {
      if (target.kind === "trace") {
        navigation.openPeek(target.traceId, undefined, {
          queryParams: { peekType: "trace" },
        });
        return;
      }
      if (target.kind === "observation") {
        navigation.openPeek(target.observationId, undefined, {
          queryParams: {
            peekType: "observation",
            traceId: target.traceId,
            observation: target.observationId,
          },
        });
        return;
      }
      if (target.kind === "session") {
        navigation.openPeek(target.sessionId, undefined, {
          queryParams: { peekType: "session" },
        });
        return;
      }
      assertUnreachable(target);
    },
    [navigation],
  );

  return {
    peekType,
    openPeekEntity,
    closePeek: navigation.closePeek,
    expandPeek: navigation.expandPeek,
    tableName: navigation.tableName,
    isV4: navigation.isV4,
  };
}
