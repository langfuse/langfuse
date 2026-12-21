import { createContext, type ReactNode, useContext, useState } from "react";
import { ChartTimeRangeSelectionProvider } from "@/src/features/widgets/chart-library/ChartTimeRangeSelectionProvider";
import { type ChartProps } from "@/src/features/widgets/chart-library/chart-props";

type ChartSync = NonNullable<ChartProps["sync"]>;
const DashboardChartSyncContext = createContext<ChartSync | undefined>(
  undefined,
);

export function DashboardChartSyncProvider({
  children,
  onTimeRangeSelect,
}: {
  children: ReactNode;
  onTimeRangeSelect?: (range: { from: Date; to: Date }) => void;
}) {
  const [activeKey, setActiveKey] = useState<string>();
  const synced = (
    <DashboardChartSyncContext.Provider
      value={{ activeKey, onActiveKeyChange: setActiveKey }}
    >
      {children}
    </DashboardChartSyncContext.Provider>
  );
  if (!onTimeRangeSelect) return synced;
  return (
    <ChartTimeRangeSelectionProvider onTimeRangeSelect={onTimeRangeSelect}>
      {synced}
    </ChartTimeRangeSelectionProvider>
  );
}

export function useDashboardChartSync(): ChartSync {
  const shared = useContext(DashboardChartSyncContext);
  const [activeKey, setActiveKey] = useState<string>();
  return shared ?? { activeKey, onActiveKeyChange: setActiveKey };
}
