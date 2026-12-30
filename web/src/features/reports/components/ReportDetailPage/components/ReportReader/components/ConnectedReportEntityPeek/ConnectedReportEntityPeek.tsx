import { TablePeekViewObservationDetail } from "@/src/components/table/peek/TablePeekViewObservationDetail";
import { TablePeekViewSessionDetail } from "@/src/components/table/peek/TablePeekViewSessionDetail/TablePeekViewSessionDetail";
import { TablePeekViewTraceDetail } from "@/src/components/table/peek/TablePeekViewTraceDetail";
import { assertUnreachable } from "@/src/utils/types";
import { type ReportPeekType } from "../../hooks/useReportEntityPeek";

const PEEK_EVENT_OPTIONS = {
  ignoredSelectors: ["[data-report-entity-pill]"],
};

export function ConnectedReportEntityPeek({
  projectId,
  peekType,
  closePeek,
  expandPeek,
  tableName,
  isV4,
}: {
  projectId: string;
  peekType: ReportPeekType;
  closePeek: () => void;
  expandPeek: (openInNewTab: boolean) => void;
  tableName: string;
  isV4: boolean;
}) {
  if (peekType === "trace") {
    return (
      <TablePeekViewTraceDetail
        projectId={projectId}
        itemType="TRACE"
        closePeek={closePeek}
        expandPeek={expandPeek}
        tableName={tableName}
        isV4={isV4}
        peekEventOptions={PEEK_EVENT_OPTIONS}
      />
    );
  }

  if (peekType === "observation") {
    return (
      <TablePeekViewObservationDetail
        projectId={projectId}
        itemType="TRACE"
        closePeek={closePeek}
        expandPeek={expandPeek}
        tableName={tableName}
        isV4={isV4}
        peekEventOptions={PEEK_EVENT_OPTIONS}
      />
    );
  }

  if (peekType === "session") {
    return (
      <TablePeekViewSessionDetail
        projectId={projectId}
        closePeek={closePeek}
        expandPeek={expandPeek}
        tableName={tableName}
        isV4={isV4}
        peekEventOptions={PEEK_EVENT_OPTIONS}
      />
    );
  }

  return assertUnreachable(peekType);
}
