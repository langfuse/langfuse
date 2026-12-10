import { SavedWidgetEditor } from "./components/SavedWidgetEditor";
import { useRouter } from "next/router";
import {
  asSingleQueryParam,
  useReadyRouteParams,
} from "@/src/hooks/useReadyRouteParams";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";

export default function NewWidgetPage() {
  const route = useReadyRouteParams(["projectId"]);
  const router = useRouter();
  if (!route.ready) return <RouteParamsPendingFallback />;
  return (
    <SavedWidgetEditor
      projectId={route.params.projectId}
      dashboardId={asSingleQueryParam(router.query.dashboardId)}
    />
  );
}
