import { ArrowButton } from "../ArrowButton/ArrowButton";
import { LogoRow, type RowLogo } from "../LogoRow/LogoRow";

type PathCardProps = {
  title: string;
  line: string;
  logos: RowLogo[];
  count: string;
  detail: string;
  action: string;
  onPick: () => void;
};

/** A filled card for one way in: what it traces, what it works with, and its button. */
export function PathCard({
  title,
  line,
  logos,
  count,
  detail,
  action,
  onPick,
}: PathCardProps) {
  return (
    <article className="bg-muted/60 flex h-full flex-col gap-10 rounded-lg p-6">
      <div className="flex flex-col gap-1.5">
        <h3 className="text-base font-bold">{title}</h3>
        <p className="text-muted-foreground text-sm">{line}</p>
      </div>
      <div className="mt-auto flex flex-col items-start gap-4">
        <LogoRow logos={logos} count={count} detail={detail} />
        <ArrowButton text={action} onClick={onPick} />
      </div>
    </article>
  );
}
