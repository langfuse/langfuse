/**
 * Empty cell component for when there's no data for an experiment.
 */
export const ExperimentGridCellEmpty = () => {
  return (
    <div className="flex h-full w-full min-w-0 items-start justify-start p-2">
      <span className="text-muted-foreground text-xs">No data</span>
    </div>
  );
};
