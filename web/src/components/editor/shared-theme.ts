import { type CreateThemeOptions } from "@uiw/codemirror-themes";
import { tags as t } from "@lezer/highlight";

export const defaultSettingsBothThemes: CreateThemeOptions["settings"] = {
  // Route all editors to the app's mono font token (IBM Plex Mono + fallbacks)
  // instead of CodeMirror's generic `monospace` default. createTheme applies
  // this to `.cm-scroller`, which `.cm-content` and `.cm-gutters` inherit.
  fontFamily: "var(--font-mono)",
  background: "hsl(var(--background))",
  foreground: "hsl(var(--foreground))",
  caret: "hsl(var(--foreground))",
  gutterBackground: "hsl(var(--sidebar-background))",
  gutterForeground: "hsl(var(--sidebar-foreground))",
  gutterBorder: "hsl(var(--sidebar-border))",
  gutterActiveForeground: "hsl(var(--sidebar-primary))",
  selection: "hsl(var(--accent))",
  selectionMatch: "hsl(var(--muted))",
  lineHighlight: "hsl(var(--muted))",
};

export const bothThemeStyles: CreateThemeOptions["styles"] = [
  { tag: t.invalid, color: "var(--dark-red)" },
  {
    tag: [
      t.name,
      t.deleted,
      t.character,
      t.macroName,
      t.propertyName,
      t.variableName,
      t.labelName,
      t.definition(t.name),
    ],
    color: "hsl(var(--primary-accent))",
  },
  { tag: t.strong, fontWeight: "var(--font-weight-bold)" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.link, textDecoration: "underline" },
];
