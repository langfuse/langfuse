import Link from "next/link";
import {
  ArrowUpRight,
  LayoutDashboard,
  type IconComponent,
} from "@langfuse/icons";

import { Card } from "@/src/components/design-system/Card/Card";
import { VisualizationFrame } from "@/src/components/design-system/charts/VisualizationFrame/VisualizationFrame";
import { numberFormatter } from "@/src/utils/numbers";

type GlanceAction = { label: string } & (
  | { href: string }
  | { onClick: () => void }
);

type GlanceRows =
  | {
      type: "bars";
      items: { name: string; count: number }[];
      /** What a full bar stands for. */
      total: number;
    }
  | {
      type: "table";
      columns: readonly [string, string, string];
      items: { id: string; cells: readonly [string, string, string] }[];
    };

export type HomeGlanceCard = {
  title: string;
  href: string;
  /** Shown while the card is hovered or holds keyboard focus. */
  hoverLink?: { href: string; label: string };
  value: string;
  caption: string;
  isPending: boolean;
  /** A failed query: shown in place of the number, the rows and the next step. */
  error?: { message: string; onRetry: () => void };
  /** Shown when there are no rows and no next step. */
  emptyText: string;
  /** The step that fills an empty card. */
  nextStep?: GlanceAction;
  rows: GlanceRows;
};

const LINK_CLASS_NAME =
  "text-link hover:text-link-hover inline-flex max-w-full items-baseline gap-1 text-xs leading-normal font-bold";

function GlanceLink({
  action,
  icon: Icon,
  noCapture,
}: {
  action: GlanceAction;
  icon?: IconComponent;
  /** Keeps a label that carries project data out of session replay. */
  noCapture?: boolean;
}) {
  const content = (
    <>
      {Icon ? (
        <Icon size="base" color="inherit" __rawClassName="self-center" />
      ) : null}
      <span
        className={noCapture ? "ph-no-capture truncate" : "truncate"}
        title={action.label}
      >
        {action.label}
      </span>
    </>
  );

  return "href" in action ? (
    <Link href={action.href} className={LINK_CLASS_NAME} prefetch={false}>
      {content}
    </Link>
  ) : (
    <button type="button" className={LINK_CLASS_NAME} onClick={action.onClick}>
      {content}
    </button>
  );
}

function GlanceCardSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <div className="bg-skeleton h-8 w-28 rounded-sm" />
      <div className="bg-skeleton h-4 w-full rounded-sm" />
      <div className="bg-skeleton h-4 w-full rounded-sm" />
      <div className="bg-skeleton h-4 w-2/3 rounded-sm" />
    </div>
  );
}

function GlanceBarRows({
  items,
  total,
}: {
  items: { name: string; count: number }[];
  total: number;
}) {
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {items.map((item) => (
        <li key={item.name} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <span className="ph-no-capture min-w-0 truncate" title={item.name}>
              {item.name}
            </span>
            <span className="text-foreground-secondary font-mono text-xs">
              {numberFormatter(item.count, 0)}
            </span>
          </div>
          {/* Share of the total. An SVG so the width is an attribute. */}
          <svg aria-hidden className="text-muted-blue h-1.5 w-full">
            <rect
              width={`${total > 0 ? Math.max(1, (item.count / total) * 100) : 0}%`}
              height="100%"
              rx="3"
              fill="currentColor"
            />
          </svg>
        </li>
      ))}
    </ul>
  );
}

function GlanceTable({
  columns,
  items,
}: {
  columns: readonly [string, string, string];
  items: { id: string; cells: readonly [string, string, string] }[];
}) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-muted-foreground">
          <th className="pb-1 text-left font-normal">{columns[0]}</th>
          <th className="pb-1 pl-5 text-right font-normal">{columns[1]}</th>
          <th className="pb-1 pl-5 text-right font-normal">{columns[2]}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={item.id}>
            <td
              className="ph-no-capture w-full max-w-0 truncate py-1 align-baseline"
              title={item.cells[0]}
            >
              {item.cells[0]}
            </td>
            <td className="py-1 pl-5 text-right align-baseline font-mono text-xs whitespace-nowrap">
              {item.cells[1]}
            </td>
            <td className="py-1 pl-5 text-right align-baseline font-mono text-xs whitespace-nowrap">
              {item.cells[2]}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// One line high for both variants, so the cards stay level.
const FOOTER_CLASS_NAME = "flex min-h-5 items-center";

/** The line under a card's rows: its next step, or why it has no rows. */
function GlanceCardFooter({
  nextStep,
  emptyText,
}: Pick<HomeGlanceCard, "nextStep" | "emptyText">) {
  if (nextStep) {
    return (
      <div className={FOOTER_CLASS_NAME}>
        <GlanceLink action={nextStep} />
      </div>
    );
  }

  return (
    <div className={FOOTER_CLASS_NAME}>
      <p className="text-muted-foreground text-sm">{emptyText}</p>
    </div>
  );
}

function GlanceCard({ card }: { card: HomeGlanceCard | null }) {
  if (!card) {
    return (
      <Card>
        <div className="flex flex-col gap-3 p-4">
          <div className="bg-skeleton h-5 w-20 rounded-sm" />
          <GlanceCardSkeleton />
        </div>
      </Card>
    );
  }

  const isEmpty = card.rows.items.length === 0;

  return (
    <Card>
      <article className="group/glance flex flex-col gap-3 p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-base font-bold">
            <Link
              href={card.href}
              className="inline-flex items-baseline gap-1 underline-offset-3 hover:underline"
            >
              <span>{card.title}</span>
              <ArrowUpRight
                size="sm"
                color="muted"
                __rawClassName="self-center"
                aria-hidden
              />
            </Link>
          </h3>
          {card.hoverLink ? (
            <span className="pointer-events-none flex min-w-0 opacity-0 transition-opacity group-focus-within/glance:pointer-events-auto group-focus-within/glance:opacity-100 group-hover/glance:pointer-events-auto group-hover/glance:opacity-100">
              <GlanceLink action={card.hoverLink} />
            </span>
          ) : null}
        </div>
        {card.error ? (
          <VisualizationFrame content={{ type: "error", ...card.error }} />
        ) : null}
        {!card.error && card.isPending ? <GlanceCardSkeleton /> : null}
        {!card.error && !card.isPending ? (
          <>
            <div className="flex flex-col gap-0.5">
              <span className="text-3xl font-bold">{card.value}</span>
              <span className="text-muted-foreground text-sm">
                {card.caption}
              </span>
            </div>
            {card.rows.type === "bars" && !isEmpty ? (
              <GlanceBarRows items={card.rows.items} total={card.rows.total} />
            ) : null}
            {card.rows.type === "table" && !isEmpty ? (
              <GlanceTable
                columns={card.rows.columns}
                items={card.rows.items}
              />
            ) : null}
            {isEmpty || card.nextStep ? (
              <GlanceCardFooter
                nextStep={card.nextStep}
                emptyText={card.emptyText}
              />
            ) : null}
          </>
        ) : null}
      </article>
    </Card>
  );
}

/** Home's summary under the Ask section: a headline number and top rows per card. */
export function HomeAtAGlanceView({
  dashboardLink,
  cards,
}: {
  dashboardLink: { href: string; label: string };
  /** Three slots; null while it is not known yet which card fills one. */
  cards: readonly [
    HomeGlanceCard | null,
    HomeGlanceCard | null,
    HomeGlanceCard | null,
  ];
}) {
  return (
    <section
      aria-labelledby="home-at-a-glance-title"
      className="@container flex flex-col gap-3.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="home-at-a-glance-title" className="text-lg font-bold">
          At a glance
        </h2>
        <GlanceLink action={dashboardLink} icon={LayoutDashboard} noCapture />
      </div>
      <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
        <GlanceCard card={cards[0]} />
        <GlanceCard card={cards[1]} />
        <GlanceCard card={cards[2]} />
      </div>
    </section>
  );
}
