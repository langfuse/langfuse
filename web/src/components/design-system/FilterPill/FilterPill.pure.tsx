export function FilterPill({
  column,
  operator,
  value,
  numericValue,
}: {
  column: string;
  operator: string;
  value: string;
  numericValue: boolean;
}) {
  return (
    <span className="ph-no-capture bg-secondary hover:border-border-contrast rounded-sm border border-transparent px-1.5 py-0.5 text-xs whitespace-nowrap">
      <span className="text-qlang-field">{column}</span>{" "}
      <span className="text-muted-foreground">{operator}</span>
      {value !== "" && (
        <>
          {" "}
          <span
            className={numericValue ? "text-qlang-number" : "text-qlang-value"}
          >
            {value}
          </span>
        </>
      )}
    </span>
  );
}
