import { useEffect, useState, type ReactNode } from "react";

/** How long the table stays hidden while the page's check hasn't answered. */
const REVEAL_DELAY_MS = 400;

type TableRevealProps = {
  /** The page's check said there is data. */
  isAnswered: boolean;
  children: (isShown: boolean) => ReactNode;
};

/** The page's table, mounted at once so its queries start with the check, and hidden until the check says there is data or 400 ms pass, so an empty page never shows it. Key it by project: the delay counts per project. */
export function TableReveal({ isAnswered, children }: TableRevealProps) {
  const [isPastDelay, setIsPastDelay] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsPastDelay(true), REVEAL_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  const isShown = isAnswered || isPastDelay;
  return (
    // `contents` adds no box, so showing the table moves nothing
    <div
      className={isShown ? "contents" : "invisible contents"}
      aria-hidden={isShown ? undefined : true}
      inert={!isShown}
    >
      {children(isShown)}
    </div>
  );
}
