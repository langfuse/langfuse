import { type ComponentProps } from "react";
import { useTheme } from "next-themes";

import { SyntaxHighlight as PureSyntaxHighlight } from "./SyntaxHighlight.pure";

export function SyntaxHighlight({
  theme,
  ...props
}: Omit<ComponentProps<typeof PureSyntaxHighlight>, "theme"> & {
  theme?: ComponentProps<typeof PureSyntaxHighlight>["theme"];
}) {
  const { resolvedTheme } = useTheme();
  return (
    <PureSyntaxHighlight
      {...props}
      theme={theme ?? (resolvedTheme === "dark" ? "dark" : "light")}
    />
  );
}
