"use client";

import { type ComponentProps } from "react";
import { useTheme } from "next-themes";
import { CodeSection as PureCodeSection } from "./CodeSection.pure";

export function CodeSection(
  props: Omit<ComponentProps<typeof PureCodeSection>, "theme">,
) {
  const { resolvedTheme } = useTheme();
  return (
    <PureCodeSection
      {...props}
      theme={resolvedTheme === "dark" ? "dark" : "light"}
    />
  );
}
