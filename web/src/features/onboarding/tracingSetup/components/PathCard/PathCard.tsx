import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import type { PathCardCopy } from "../../constants/pathCards";
import { ArrowButton } from "../ArrowButton/ArrowButton";
import { LogoRow } from "../LogoRow/LogoRow";

type PathCardProps = PathCardCopy &
  ({ isLoading: true } | { isLoading: false; onPick: () => void });

/** A filled card for one way in: what it traces, what it works with, and its button. While loading, the same card with its words as grey bars. */
export function PathCard(props: PathCardProps) {
  const { title, line, logos, count, detail, action } = props;
  return (
    <article
      aria-hidden={props.isLoading}
      className="bg-muted/60 flex h-full flex-col gap-10 rounded-lg p-6"
    >
      <div className="flex flex-col gap-1.5">
        <h3 className="text-base font-bold">
          {props.isLoading ? <SkeletonText text={title} /> : title}
        </h3>
        <p className="text-muted-foreground text-sm">
          {props.isLoading ? <SkeletonText text={line} /> : line}
        </p>
      </div>
      <div className="mt-auto flex flex-col items-start gap-4">
        <LogoRow
          logos={logos}
          count={count}
          detail={detail}
          isLoading={props.isLoading}
        />
        {props.isLoading ? (
          <ArrowButton isLoading text={action} />
        ) : (
          <ArrowButton isLoading={false} text={action} onClick={props.onPick} />
        )}
      </div>
    </article>
  );
}
