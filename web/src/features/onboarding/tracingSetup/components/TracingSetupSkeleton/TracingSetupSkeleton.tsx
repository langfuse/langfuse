import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { INITIAL_TRACING_SETUP } from "../../constants/initialTracingSetup";
import {
  APP_CARD,
  CODING_AGENT_CARD,
  type PathCardCopy,
} from "../../constants/pathCards";
import { SETUP_STEP_LABELS } from "../../constants/setupSteps";
import { setupHeading } from "../../fns/setupHeading";
import { OrDivider } from "../OrDivider/OrDivider";

/** The setup's first screen in grey while the first-trace check runs: TracingSetup's layout and words, so nothing moves when the setup arrives. */
export function TracingSetupSkeleton() {
  const heading = setupHeading(INITIAL_TRACING_SETUP);
  return (
    <section
      aria-busy="true"
      aria-label="Tracing setup"
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-10 sm:px-6"
    >
      <span role="status" className="sr-only">
        Checking for traces…
      </span>
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 grow basis-80 flex-col gap-1.5">
          <p className="text-2xl tracking-tight">
            <SkeletonText text={heading.title} />
          </p>
          <p className="text-base">
            <SkeletonText text={heading.line} />
          </p>
        </div>
        <ol
          aria-hidden="true"
          className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-x-0"
        >
          {SETUP_STEP_LABELS.map((label, index) => (
            <li key={label} className="flex items-center">
              {index > 0 && (
                <span className="bg-border mx-1.5 hidden h-px w-3 sm:block" />
              )}
              <span className="inline-flex h-7 items-center gap-1.5 text-xs">
                <span className="bg-skeleton size-5 rounded-sm" />
                <SkeletonText text={label} />
              </span>
            </li>
          ))}
        </ol>
      </header>
      <div
        aria-hidden="true"
        className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]"
      >
        <CardSkeleton {...APP_CARD} />
        <OrDivider isPlaceholder />
        <CardSkeleton {...CODING_AGENT_CARD} />
      </div>
    </section>
  );
}

/** A path card in grey: PathCard's boxes and words, so the card keeps its size when the real one replaces it. */
function CardSkeleton({
  title,
  line,
  logos,
  count,
  detail,
  action,
}: PathCardCopy) {
  return (
    <div className="bg-muted/60 flex h-full flex-col gap-10 rounded-lg p-6">
      <div className="flex flex-col gap-1.5">
        <p className="text-base font-bold">
          <SkeletonText text={title} />
        </p>
        <p className="text-sm">
          <SkeletonText text={line} />
        </p>
      </div>
      <div className="mt-auto flex flex-col items-start gap-4">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <ul className="flex -space-x-1">
            {logos.map((logo) => (
              <li key={logo.name} className="ring-muted rounded-full ring-2">
                <span className="bg-background block size-5 animate-pulse rounded-full" />
              </li>
            ))}
          </ul>
          <p className="text-xs">
            <span className="font-bold">
              <SkeletonText text={count} />
            </span>
            <SkeletonText text={`, ${detail}`} />
          </p>
        </div>
        <span className="bg-background inline-flex h-8 animate-pulse items-center gap-1.5 rounded-md px-3 text-sm whitespace-nowrap text-transparent">
          {action}
          <span className="size-3.5" />
        </span>
      </div>
    </div>
  );
}
