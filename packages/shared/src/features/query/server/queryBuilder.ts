import { type z } from "zod";
import { shouldSkipScoresDedup } from "../../../server/clickhouse/queryOptions";
import {
  type QueryType,
  type ViewDeclarationType,
  type ViewVersion,
  type views,
  query as queryModel,
  SCORES_LISTABLE_COUNT_VIEW,
} from "../types";

import { getViewDeclaration } from "../dataModel";
import { InvalidRequestError } from "../../../errors/InvalidRequestError";
import { env } from "../../../env";
import type { PredicateSearch } from "../../../query-ast/predicate";
import {
  AGENT_SCOPE_UNSUPPORTED_MESSAGE,
  type AgentScope,
  isAgentScopeSupported,
} from "../../../query-ast/agentScope";
import { billableUnitsAstView } from "./billableUnitsQuery";
import { scoresAstView } from "./scoresQuery";
import { eventsObservationsAstView } from "./eventsObservationsQuery";
import { eventsTracesAstView } from "./eventsTracesQuery";
import { buildSqlText } from "./sqlTextQuery";
import { astViewsByDeclaration, type BuildContext } from "./astViewQuery";

/**
 * The builder of each declaration that compiles through the query AST,
 * keyed by declaration; a declaration missing here is built as SQL text.
 * @internal
 */
export const AST_VIEWS = astViewsByDeclaration([
  billableUnitsAstView,
  eventsObservationsAstView,
  eventsTracesAstView,
  scoresAstView,
]);

export class QueryBuilder {
  private chartConfig?: { bins?: number; row_limit?: number };
  private version: ViewVersion;
  private rootEventConditionMaxWindowHours: number =
    env.LANGFUSE_ROOT_EVENT_CONDITION_MAX_WINDOW_HOURS;

  constructor(
    chartConfig?: { bins?: number; row_limit?: number },
    version: ViewVersion = "v1",
  ) {
    this.chartConfig = chartConfig;
    this.version = version;
  }

  setRootEventConditionMaxWindowHours(hours: number): void {
    this.rootEventConditionMaxWindowHours = hours;
  }

  /** The {@link BuildContext} of a `build` call for `projectId`. */
  private astContext(
    projectId: string,
    enableSingleLevelOptimization: boolean,
    agentScope?: AgentScope,
    search?: PredicateSearch,
  ): BuildContext {
    return {
      projectId,
      agentScope,
      search,
      version: this.version,
      chartConfig: this.chartConfig,
      enableSingleLevelOptimization,
      skipScoresFinal: shouldSkipScoresDedup(projectId),
      rootEventConditionMaxWindowHours: this.rootEventConditionMaxWindowHours,
    };
  }

  private getViewDeclaration(
    viewName: z.infer<typeof views> | typeof SCORES_LISTABLE_COUNT_VIEW,
  ): ViewDeclarationType {
    return getViewDeclaration(viewName, this.version);
  }

  /**
   * The ClickHouse SQL and parameters of `query` for `projectId`. The
   * declarations in {@link AST_VIEWS} compile through the query AST; every
   * other v1 view is assembled as SQL text ({@link buildSqlText}).
   *
   * Errors: `InvalidRequestError` for a query the schema or the view rejects;
   * `QueryCompileError` for a v2 declaration missing from {@link AST_VIEWS}.
   */
  public async build(
    query: QueryType,
    projectId: string,
    enableSingleLevelOptimization = false,
    agentScope?: AgentScope,
    search?: PredicateSearch,
  ): Promise<{ query: string; parameters: Record<string, unknown> }> {
    assertAgentScopeSupported(agentScope, this.version, query.view);
    if (search && (this.version !== "v2" || query.view !== "observations")) {
      throw new InvalidRequestError(
        "Tracing search is only supported for v2 observations queries.",
      );
    }
    const parseResult = queryModel.safeParse(query);
    if (!parseResult.success) {
      throw new InvalidRequestError(
        `Invalid query: ${JSON.stringify(parseResult.error.issues)}`,
      );
    }
    const view = this.getViewDeclaration(query.view);
    const astView = AST_VIEWS.get(view);
    if (astView) {
      return astView(
        query,
        view,
        this.astContext(
          projectId,
          enableSingleLevelOptimization,
          agentScope,
          search,
        ),
      );
    }
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
    return buildSqlText(
      query,
      view,
      projectId,
      enableSingleLevelOptimization,
      this.version,
      this.chartConfig,
    );
  }
}

/** Rejects a scope the target view would silently ignore, rather than broadening the query. */
function assertAgentScopeSupported(
  agentScope: AgentScope | undefined,
  version: ViewVersion,
  view: string,
): void {
  if (agentScope && !isAgentScopeSupported(version, view)) {
    throw new InvalidRequestError(AGENT_SCOPE_UNSUPPORTED_MESSAGE);
  }
}
