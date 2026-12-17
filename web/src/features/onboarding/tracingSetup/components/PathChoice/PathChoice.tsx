import { APP_CARD, CODING_AGENT_CARD } from "../../constants/pathCards";
import type { SetupPath } from "../../types";
import { OrDivider } from "../OrDivider/OrDivider";
import { PathCard } from "../PathCard/PathCard";

type PathChoiceProps =
  | { isLoading: true }
  | { isLoading: false; onPick: (path: SetupPath) => void };

/** The setup's first step: two filled cards, the app or the coding agent, with an "or" between them. While loading, both cards in grey. */
export function PathChoice(props: PathChoiceProps) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      {props.isLoading ? (
        <PathCard {...APP_CARD} isLoading />
      ) : (
        <PathCard
          {...APP_CARD}
          isLoading={false}
          onPick={() => props.onPick("app")}
        />
      )}
      <OrDivider isLoading={props.isLoading} />
      {props.isLoading ? (
        <PathCard {...CODING_AGENT_CARD} isLoading />
      ) : (
        <PathCard
          {...CODING_AGENT_CARD}
          isLoading={false}
          onPick={() => props.onPick("codingAgent")}
        />
      )}
    </div>
  );
}
