import { memo, type ComponentProps } from "react";
import { useTheme } from "next-themes";
import { Codeblock as PureCodeblock } from "./Codeblock.pure";

export const Codeblock = memo(function Codeblock({
  theme,
  ...props
}: Omit<ComponentProps<typeof PureCodeblock>, "theme"> & {
  theme?: ComponentProps<typeof PureCodeblock>["theme"];
}) {
  const { resolvedTheme } = useTheme();
  return (
    <PureCodeblock
      {...props}
      theme={theme ?? (resolvedTheme === "dark" ? "dark" : "light")}
    />
  );
});
