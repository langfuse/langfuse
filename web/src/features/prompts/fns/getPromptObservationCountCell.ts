type PromptObservationCountRow = {
  type: "folder" | "text" | "chat";
  fullPath: string;
};

export function getPromptObservationCountCell({
  projectId,
  row,
  numberOfObservations,
  metricsStatus,
}: {
  projectId: string;
  row: PromptObservationCountRow;
  numberOfObservations: number | null | undefined;
  metricsStatus: "pending" | "error" | "success";
}) {
  if (row.type === "folder") return undefined;
  if (metricsStatus === "error") {
    return {
      type: "text" as const,
      value: "–",
      tooltip: "Couldn't load observation count",
    };
  }
  if (metricsStatus !== "success") {
    return { type: "loading" as const, skeleton: "half-width" as const };
  }

  const filter = encodeURIComponent(
    `promptName;stringOptions;;any of;${row.fullPath}`,
  );
  return {
    type: "link" as const,
    props: {
      path: `/project/${projectId}/observations?filter=${numberOfObservations ? filter : ""}`,
      value: numberOfObservations?.toLocaleString() ?? "",
    },
  };
}
