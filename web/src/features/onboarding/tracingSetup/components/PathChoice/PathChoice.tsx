import { APP_CARD, CODING_AGENT_CARD } from "../../constants/pathCards";
import type { SetupPath } from "../../types";
import { OrDivider } from "../OrDivider/OrDivider";
import { PathCard } from "../PathCard/PathCard";

type PathChoiceProps = {
  onPick: (path: SetupPath) => void;
};

/** The setup's first step: two filled cards, the app or the coding agent, with an "or" between them. */
export function PathChoice({ onPick }: PathChoiceProps) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <PathCard {...APP_CARD} onPick={() => onPick("app")} />
      <OrDivider isPlaceholder={false} />
      <PathCard {...CODING_AGENT_CARD} onPick={() => onPick("codingAgent")} />
    </div>
  );
}
