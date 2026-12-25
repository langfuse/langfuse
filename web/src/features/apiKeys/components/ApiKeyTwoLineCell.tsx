/** ApiKeyTwoLineCell stacks a value over a muted detail line */
export function ApiKeyTwoLineCell({
  primary,
  secondary,
}: {
  primary: string;
  secondary: string;
}) {
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="truncate" title={primary}>
        {primary}
      </span>
      <span className="text-muted-foreground text-[0.625rem] whitespace-nowrap">
        {secondary}
      </span>
    </span>
  );
}
