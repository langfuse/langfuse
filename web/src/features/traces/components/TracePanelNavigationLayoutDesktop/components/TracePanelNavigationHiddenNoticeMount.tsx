import { useTraceData } from "@/src/features/traces/contexts/TraceDataProvider";
import { TracePanelNavigationHiddenNotice } from "./TracePanelNavigationHiddenNotice";

/** Mounts the hidden-observations notice only when trace data is available. */
export function TracePanelNavigationHiddenNoticeMount() {
  const { hiddenObservationsCount } = useTraceData();

  return (
    <div className="contents">
      {hiddenObservationsCount > 0 && <TracePanelNavigationHiddenNotice />}
    </div>
  );
}
