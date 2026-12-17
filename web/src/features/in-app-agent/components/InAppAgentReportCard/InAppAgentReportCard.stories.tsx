import Link from "next/link";
import preview from "../../../../../.storybook/preview";
import { expect } from "storybook/test";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  ClipboardPen,
} from "@langfuse/icons";
import { InAppAgentReportCard } from "./InAppAgentReportCard";
import styles from "./InAppAgentReportCardVariants.module.css";

const meta = preview.meta({
  component: InAppAgentReportCard,
});

export const Default = meta.story({
  args: {
    title: "Weekly latency spike investigation",
    href: "/project/project-1/reports/report-1",
  },
});

export const WithLongTitle = meta.story({
  args: {
    title:
      "Production checkout agent error breakdown and retrieval latency regression across EU and US regions",
    href: "/project/project-1/reports/report-2",
  },
});

export const Variants = meta.story({
  args: {
    title: "Weekly latency spike investigation",
    href: "/project/project-1/reports/report-1",
  },
  render: ({ title, href }) => {
    const focusRing =
      "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-hidden";

    const items = [
      {
        id: "1",
        name: "1. Dot-Grid Panel (Gateway-inspired)",
        note: "Subtle dot-grid surface with an elevated card icon chip that stays brighter than the panel on hover.",
        element: (
          <Link
            href={href}
            className={`group ph-no-capture border-border hover:border-border-contrast flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 no-underline transition-all ${styles.dotGridPanel} ${focusRing}`}
          >
            <span
              aria-hidden
              className="bg-card border-border text-foreground flex size-9 shrink-0 items-center justify-center rounded-lg border shadow-xs transition-transform group-hover:-translate-y-0.5"
            >
              <ClipboardPen size="base" color="inherit" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className="text-foreground truncate text-sm leading-tight font-bold"
                title={title}
              >
                {title}
              </span>
              <span className="text-muted-foreground text-xs leading-tight">
                Report
              </span>
            </span>
            <span
              aria-hidden
              className="text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5"
            >
              <ArrowRight size="base" color="inherit" />
            </span>
          </Link>
        ),
      },
      {
        id: "2",
        name: "2. Mini Report Peek (Home Banner-inspired)",
        note: "Soft section surface with a miniature report card & chart silhouette peeking from the bottom-right.",
        element: (
          <Link
            href={href}
            className={`group ph-no-capture bg-surface-section border-border/80 hover:border-border-contrast hover:bg-muted/70 relative flex w-full items-center gap-3 overflow-hidden rounded-xl border px-3.5 py-3 no-underline transition-colors ${focusRing}`}
          >
            <span className="flex min-w-0 flex-1 flex-col gap-1 pr-2">
              <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs leading-tight">
                <ClipboardPen size="sm" color="inherit" aria-hidden />
                <span>Report</span>
              </span>
              <span
                className="text-foreground truncate text-sm leading-tight font-bold"
                title={title}
              >
                {title}
              </span>
            </span>
            <span
              aria-hidden
              className="bg-card border-border -mb-3 flex h-12 w-20 shrink-0 flex-col justify-between self-end rounded-t-md border border-b-0 px-2 pt-1.5 pb-1 shadow-xs transition-transform group-hover:-translate-y-0.5"
            >
              <span className="flex flex-col gap-1">
                <span className="bg-foreground/20 block h-1 w-10 rounded-full" />
                <span className="bg-muted-foreground/25 block h-1 w-14 rounded-full" />
              </span>
              <span className="flex items-end gap-1 pt-1">
                <span
                  className={`block h-2.5 w-2.5 rounded-t-[2px] ${styles.miniBarViolet}`}
                />
                <span
                  className={`block h-4 w-2.5 rounded-t-[2px] ${styles.miniBarBlue}`}
                />
                <span
                  className={`block h-3 w-2.5 rounded-t-[2px] ${styles.miniBarAmber}`}
                />
                <span
                  className={`block h-5 w-2.5 rounded-t-[2px] ${styles.miniBarViolet}`}
                />
              </span>
            </span>
          </Link>
        ),
      },
      {
        id: "3",
        name: "3. Tinted Accent Tile",
        note: "Crisp card surface with a soft violet icon tile and subtle elevation shift on hover.",
        element: (
          <Link
            href={href}
            className={`group ph-no-capture bg-card border-border hover:border-border-contrast flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 no-underline shadow-xs transition-all hover:shadow-sm ${focusRing}`}
          >
            <span
              aria-hidden
              className="bg-light-violet text-dark-violet flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors"
            >
              <ClipboardPen size="base" color="inherit" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className="text-foreground truncate text-sm leading-tight font-bold"
                title={title}
              >
                {title}
              </span>
              <span className="text-muted-foreground text-xs leading-tight">
                Report
              </span>
            </span>
            <span
              aria-hidden
              className="text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5"
            >
              <ChevronRight size="base" color="inherit" />
            </span>
          </Link>
        ),
      },
      {
        id: "4",
        name: "4. Left Accent Stripe",
        note: "Clean card with a crisp violet edge bar and unboxed icon so the whole surface can tint cleanly on hover.",
        element: (
          <Link
            href={href}
            className={`group ph-no-capture bg-card border-border hover:border-border-contrast hover:bg-surface-section relative flex w-full items-center gap-3 overflow-hidden rounded-lg border py-2.5 pr-3 pl-4 no-underline shadow-xs transition-colors ${focusRing}`}
          >
            <span
              aria-hidden
              className="bg-dark-violet absolute inset-y-0 left-0 w-1 transition-all group-hover:w-1.5"
            />
            <span
              aria-hidden
              className="text-dark-violet flex size-6 shrink-0 items-center justify-center"
            >
              <ClipboardPen size="base" color="inherit" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className="text-foreground truncate text-sm leading-tight font-bold"
                title={title}
              >
                {title}
              </span>
              <span className="text-muted-foreground text-xs leading-tight">
                Report
              </span>
            </span>
            <span
              aria-hidden
              className="text-muted-foreground group-hover:text-foreground shrink-0 transition-transform group-hover:translate-x-0.5"
            >
              <ArrowRight size="base" color="inherit" />
            </span>
          </Link>
        ),
      },
      {
        id: "5",
        name: "5. Document Artifact Header",
        note: "Two-zone document card with a tinted metadata header strip and clean title body (supports 2-line wrap).",
        element: (
          <Link
            href={href}
            className={`group ph-no-capture bg-card border-border hover:border-border-contrast flex w-full flex-col overflow-hidden rounded-xl border no-underline shadow-xs transition-all hover:shadow-sm ${focusRing}`}
          >
            <span className="bg-surface-section border-border/70 flex items-center justify-between gap-2 border-b px-3 py-1.5">
              <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs leading-tight">
                <ClipboardPen size="sm" color="inherit" aria-hidden />
                <span>Report</span>
              </span>
              <span
                aria-hidden
                className="text-muted-foreground group-hover:text-foreground inline-flex items-center gap-0.5 text-xs transition-colors"
              >
                <span>Open</span>
                <ArrowUpRight size="sm" color="inherit" />
              </span>
            </span>
            <span className="px-3 py-2.5">
              <span className="text-foreground line-clamp-2 text-sm leading-snug font-bold">
                {title}
              </span>
            </span>
          </Link>
        ),
      },
      {
        id: "6",
        name: "6. Sunken Surface + Elevated Chip & Pill",
        note: "Soft sunken container where hovering deepens contrast against the elevated icon tile and Open pill.",
        element: (
          <Link
            href={href}
            className={`group ph-no-capture bg-muted dark:bg-surface-sunken hover:bg-muted/70 dark:hover:bg-muted/65 border-border/70 hover:border-border-contrast flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 no-underline transition-colors ${focusRing}`}
          >
            <span
              aria-hidden
              className="bg-card border-border text-foreground flex size-9 shrink-0 items-center justify-center rounded-lg border shadow-2xs"
            >
              <ClipboardPen size="base" color="inherit" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span
                className="text-foreground truncate text-sm leading-tight font-bold"
                title={title}
              >
                {title}
              </span>
              <span className="text-muted-foreground text-xs leading-tight">
                Report
              </span>
            </span>
            <span
              aria-hidden
              className="bg-card border-border text-foreground inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-bold shadow-2xs transition-colors"
            >
              <span>Open</span>
              <ArrowRight size="sm" color="inherit" />
            </span>
          </Link>
        ),
      },
    ];

    return (
      <div className="mx-auto flex max-w-4xl flex-col gap-6 p-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-foreground text-base font-bold">
            Report link card variants
          </h2>
          <p className="text-muted-foreground text-sm">
            Rendered at docked Halo drawer width (~380px). Hover each card to
            inspect surface and icon contrast; use Storybook&apos;s theme toggle
            to compare light and dark modes.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {items.map((item) => (
            <div
              key={item.id}
              className="border-border/60 bg-background flex max-w-96 flex-col gap-2.5 rounded-xl border p-4"
            >
              <div className="flex flex-col gap-0.5">
                <span className="text-foreground text-sm font-bold">
                  {item.name}
                </span>
                <span className="text-muted-foreground text-xs">
                  {item.note}
                </span>
              </div>
              <div className="flex flex-col gap-2 pt-1">
                <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
                  <ChevronRight size="sm" color="tertiary" aria-hidden />
                  <span>4 steps · 14s</span>
                </span>
                {item.element}
                <p className="text-foreground text-sm">
                  I created the report covering this week&apos;s latency spikes.
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  },
});

export const LinksToReport = meta.story({
  name: "(Test) Links To Report",
  args: {
    title: "Weekly latency spike investigation",
    href: "/project/project-1/reports/report-1",
  },
  play: async ({ canvas }) => {
    const link = canvas.getByRole("link", {
      name: /Weekly latency spike investigation/,
    });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute(
      "href",
      "/project/project-1/reports/report-1",
    );
    await expect(canvas.getByText("Report")).toBeVisible();
  },
});
