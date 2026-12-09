import { OBSERVATIONS_TO_TRACE_INTERVAL } from "../../repositories/constants";
import { bindUtcDateTimeParam } from "../../clickhouse/client";
import { EVENTS_LOGICAL_SPAN_STRATEGY } from "../../query-ast/schema";
import {
  FIELD_SETS,
  isEventsFieldKey,
  orderedFieldKeys,
  type FieldSetName,
} from "../../repositories/events-field-sets";
import {
  eventsFieldSelect,
  EXPERIMENT_AGGREGATION_SQL,
  SESSION_AGGREGATION_SQL,
  TRACE_AGGREGATION_SQL,
  type SessionEventsField,
} from "../../repositories/events-selects";
import {
  FilterList,
  StringFilter,
  type ClickhouseFilter,
} from "./clickhouse-filter";

/**
 * Any query builder that can produce a final query string with parameters.
 */
export interface QueryWithParams {
  buildWithParams(): { query: string; params: Record<string, any> };
}

/**
 * Builder returned by buildEventsFullTableSplitQuery.
 * Wraps CTEQueryBuilder with a simpler interface (no complex generics).
 * Callers can chain additional CTEs, JOINs, SELECTs, and ORDER BY.
 */
export interface SplitQueryBuilder extends QueryWithParams {
  withCTE(
    name: string,
    cteWithSchema: {
      query: string;
      params: Record<string, any>;
      schema?: string[];
    },
  ): SplitQueryBuilder;
  leftJoin(cteName: string, alias: string, onClause: string): SplitQueryBuilder;
  select(...expressions: string[]): SplitQueryBuilder;
  orderBy(clause: string): SplitQueryBuilder;
  orderByColumns(
    entries: OrderByEntry[],
    options?: OrderByColumnsOptions,
  ): SplitQueryBuilder;
}

/**
 * Types for structured ORDER BY API
 */
export type OrderByDirection = "ASC" | "DESC";
export type OrderByEntry = { column: string; direction: OrderByDirection };
type OrderByColumnsOptions = {
  eventTableAlias?: string;
  /**
   * Prepend `<alias>.project_id, toStartOfMinute(<alias>.start_time)` so the
   * sort matches the events table PRIMARY KEY (project_id,
   * toStartOfMinute(start_time), xxHash32(trace_id)) for read-in-order.
   * Callers should set this when the sort order leads with start_time.
   */
  matchTablePrimaryKey?: boolean;
};

const findStartTimeOrderClause = (
  entries: OrderByEntry[],
  eventTableAlias: string,
) =>
  entries.find(
    (e) => e.column.replace(/"/g, "") === `${eventTableAlias}.start_time`,
  );

const buildOrderByClause = (
  entries: OrderByEntry[],
  options: OrderByColumnsOptions = {},
) => {
  if (entries.length === 0) {
    return undefined;
  }

  const columns: string[] = [];
  const { eventTableAlias, matchTablePrimaryKey } = options;

  if (matchTablePrimaryKey && eventTableAlias) {
    // The prefix reuses the direction the caller chose for start_time so the
    // combined order stays equivalent (toStartOfMinute is monotone).
    const direction =
      findStartTimeOrderClause(entries, eventTableAlias)?.direction ?? "DESC";
    columns.push(
      `${eventTableAlias}.project_id ${direction}`,
      `toStartOfMinute(${eventTableAlias}.start_time) ${direction}`,
    );
  }

  columns.push(...entries.map((e) => `${e.column} ${e.direction}`));

  return `ORDER BY ${columns.join(", ")}`;
};

function eventsFieldSelectExpressions(fieldKeys: readonly string[]): string[] {
  return orderedFieldKeys(fieldKeys.filter(isEventsFieldKey)).map(
    (fieldKey) => eventsFieldSelect(fieldKey).sql,
  );
}

/**
 * Field sets for aggregation queries
 */
const AGGREGATION_FIELD_SETS = {
  all: Object.keys(TRACE_AGGREGATION_SQL) as Array<
    keyof typeof TRACE_AGGREGATION_SQL
  >,
} as const;

/**
 * Special symbol to explicitly opt-out of automatic project_id filtering
 *
 * @example
 * // Use when you need to query across all projects (use with caution!)
 * const builder = new EventsQueryBuilder({ projectId: NoProjectId });
 */
export const NoProjectId = Symbol("NoProjectId");
export type NoProjectIdType = typeof NoProjectId;

/**
 * Most abstract base class - contains common query building logic
 * that applies to all query types (WHERE, ORDER BY, LIMIT, params management).
 */
abstract class AbstractQueryBuilder {
  protected whereClauses: string[] = [];
  protected havingClauses: string[] = [];
  protected orderByClause = "";
  protected limitByClause = "";
  protected limitClause = "";
  protected params: Record<string, any> = {};

  /**
   * Add raw WHERE condition with optional parameters
   * Use ClickHouse parameter syntax: {paramName: Type}
   *
   * Example:
   *   .whereRaw("span_id = {id: String}", { id: "abc123" })
   */
  whereRaw(condition: string, params?: Record<string, any>): this {
    if (condition.trim()) {
      this.whereClauses.push(condition);
    }
    if (params) {
      this.params = { ...this.params, ...params };
    }
    return this;
  }

  /**
   * Add WHERE conditions from FilterList
   * Strips leading AND/OR and wraps in parentheses
   */
  where(condition: { query: string; params?: Record<string, any> }): this {
    if (condition.query.trim()) {
      const trimmedQuery = condition.query.trim().replace(/^(AND|OR)\s+/i, "");
      this.whereRaw(`(${trimmedQuery})`, condition.params);
    }
    return this;
  }

  /**
   * Apply filters from a FilterList.
   * Subclasses can override to add optimizations (e.g., partition pruning).
   */
  applyFilters(filterList: FilterList): this {
    this.where(filterList.apply());
    return this;
  }

  /**
   * Add raw HAVING condition with optional parameters.
   * Use for post-aggregation filtering in GROUP BY queries.
   */
  havingRaw(condition: string, params?: Record<string, any>): this {
    if (condition.trim()) {
      this.havingClauses.push(condition);
    }
    if (params) {
      this.params = { ...this.params, ...params };
    }
    return this;
  }

  /**
   * Add HAVING conditions from FilterList.
   * Strips leading AND/OR and wraps in parentheses.
   */
  having(condition: { query: string; params?: Record<string, any> }): this {
    if (condition.query.trim()) {
      const trimmedQuery = condition.query.trim().replace(/^(AND|OR)\s+/i, "");
      this.havingRaw(`(${trimmedQuery})`, condition.params);
    }
    return this;
  }

  /**
   * Add ORDER BY clause
   */
  orderBy(clause: string): this {
    if (clause.trim()) {
      this.orderByClause = clause;
    }
    return this;
  }

  /**
   * Add ORDER BY using OrderByEntry array for structured API
   */
  orderByColumns(
    entries: OrderByEntry[],
    options?: OrderByColumnsOptions,
  ): this {
    const orderByClause = buildOrderByClause(entries, options);
    if (orderByClause) {
      this.orderByClause = orderByClause;
    }
    return this;
  }

  /**
   * Add LIMIT and OFFSET
   */
  limit(limit?: number, offset?: number): this {
    if (limit !== undefined && offset !== undefined && offset > 0) {
      this.limitClause = "LIMIT {limit: Int32} OFFSET {offset: Int32}";
      this.params.limit = limit;
      this.params.offset = offset;
    } else if (limit !== undefined) {
      this.limitClause = "LIMIT {limit: Int32}";
      this.params.limit = limit;
    } else {
      this.limitClause = "";
    }
    return this;
  }

  /**
   * Add LIMIT 1 BY for ClickHouse deduplication
   * This is applied before the regular LIMIT clause
   *
   * @param columns - Columns to deduplicate by
   * @example
   *   .limitBy("e.span_id", "e.project_id")
   */
  limitBy(...columns: string[]): this {
    if (columns.length > 0) {
      this.limitByClause = `LIMIT 1 BY ${columns.join(", ")}`;
    }

    return this;
  }

  /**
   * Keep up to `limit` rows per unique combination of columns.
   */
  limitByCount(limit: number, ...columns: string[]): this {
    if (columns.length > 0) {
      this.limitByClause = `LIMIT {limitByCount: Int32} BY ${columns.join(", ")}`;
      this.params.limitByCount = limit;
    }

    return this;
  }

  /**
   * Conditionally apply builder operations
   */
  when<T extends AbstractQueryBuilder>(
    this: T,
    condition: boolean,

    fn: (builder: T) => T,
  ): T {
    return condition ? fn(this) : this;
  }

  /**
   * Build the final query string along with accumulated parameters
   */
  buildWithParams(): { query: string; params: Record<string, any> } {
    return {
      query: this.buildQuery(),
      params: this.params,
    };
  }

  /**
   * Helper to build LIMIT section (includes LIMIT BY if set)
   */
  protected buildLimitSection(): string {
    const parts: string[] = [];

    if (this.limitByClause) {
      parts.push(this.limitByClause);
    }
    if (this.limitClause) {
      parts.push(this.limitClause);
    }

    return parts.join("\n");
  }

  /**
   * Helper to build HAVING section
   */
  protected buildHavingSection(): string {
    if (this.havingClauses.length === 0) return "";
    return `HAVING ${this.havingClauses.join("\n  AND ")}`;
  }

  /**
   * Build the final query string - implemented by subclasses
   */
  protected abstract buildQuery(): string;
}

/**
 * Adds CTE and JOIN support to the abstract query builder
 */
abstract class AbstractCTEQueryBuilder extends AbstractQueryBuilder {
  protected ctes: string[] = [];
  protected joins: string[] = [];
  protected sampleRowCount: number | null = null;

  /** sampleRows caps the base table read at `rows` events via ClickHouse SAMPLE. */
  sampleRows(rows: number): this {
    if (rows > 0) {
      this.sampleRowCount = Math.floor(rows);
    }
    return this;
  }

  protected buildSampleSection(): string {
    return this.sampleRowCount === null ? "" : ` SAMPLE ${this.sampleRowCount}`;
  }

  /**
   * Add a CTE (Common Table Expression) to the query
   */
  withCTE(
    name: string,
    queryWithParams: { query: string; params: Record<string, any> },
  ): this {
    this.ctes.push(`${name} AS (${queryWithParams.query})`);
    this.params = { ...this.params, ...queryWithParams.params };
    return this;
  }

  /**
   * Add a JOIN of the specified kind
   */
  private join(kind: "LEFT" | "INNER", table: string, onClause: string): this {
    this.joins.push(`${kind} JOIN ${table} ${onClause}`);
    return this;
  }

  /**
   * Add a LEFT JOIN
   */
  leftJoin(table: string, onClause: string): this {
    this.join("LEFT", table, onClause);
    return this;
  }

  /**
   * Add an INNER JOIN
   */
  innerJoin(table: string, onClause: string): this {
    this.join("INNER", table, onClause);
    return this;
  }

  /**
   * Helper to build WITH clause section
   */
  protected buildCTESection(): string {
    return this.ctes.length > 0 ? `WITH ${this.ctes.join(",\n")}` : "";
  }

  /**
   * Helper to build JOIN section
   */
  protected buildJoinSection(): string {
    return this.joins.length > 0 ? this.joins.join("\n") : "";
  }

  /**
   * Helper to build WHERE section
   */
  protected buildWhereSection(): string {
    if (this.whereClauses.length === 0) return "";
    return `WHERE ${this.whereClauses.join("\n  AND ")}`;
  }
}

/**
 * Base class for events table query builders.
 * Contains shared logic for building SQL queries against the events table.
 */
abstract class BaseEventsQueryBuilder extends AbstractCTEQueryBuilder {
  protected selectFields: Set<string> = new Set();
  protected projectId: string | NoProjectIdType;

  constructor(options: { projectId: string | NoProjectIdType }) {
    super();
    this.projectId = options.projectId;
  }

  /**
   * Set ORDER BY clause. When the sort order includes e.start_time, the
   * PRIMARY KEY prefix (project_id, toStartOfMinute(start_time)) is prepended
   * for optimal ClickHouse performance.
   *
   * @example
   * builder.orderByColumns([
   *   { column: "e.start_time", direction: "DESC" },
   *   { column: "e.event_ts", direction: "DESC" },
   * ])
   * // Produces: ORDER BY e.project_id DESC, toStartOfMinute(e.start_time) DESC, e.start_time DESC, e.event_ts DESC
   */
  orderByColumns(entries: OrderByEntry[]): this {
    const orderByClause = buildOrderByClause(entries, {
      eventTableAlias: "e",
      matchTablePrimaryKey: Boolean(findStartTimeOrderClause(entries, "e")),
    });
    if (orderByClause) {
      this.orderByClause = orderByClause;
    }
    return this;
  }

  /**
   * Apply default ORDER BY for events table queries.
   * Uses start_time DESC (project_id is auto-prepended).
   */
  orderByDefault(): this {
    return this.orderByColumns([{ column: "e.start_time", direction: "DESC" }]);
  }

  /**
   * Apply filters with automatic query optimizations.
   * Adds xxHash32 optimization for trace_id equality filters.
   */
  override applyFilters(filterList: FilterList): this {
    const traceIdFilter = filterList.find(
      (f) =>
        f.clickhouseTable.startsWith("events") &&
        f.field === 'e."trace_id"' &&
        f.operator === "=",
    );
    if (traceIdFilter instanceof StringFilter) {
      this.whereRaw("xxHash32(trace_id) = xxHash32({traceIdXxHash: String})", {
        traceIdXxHash: traceIdFilter.value,
      });
    }
    super.applyFilters(filterList);
    return this;
  }

  /**
   * Build the SELECT clause - implemented by subclasses
   */
  protected abstract buildSelectClause(): string;

  /**
   * Build the GROUP BY clause - implemented by subclasses
   * Returns empty string for non-aggregation queries
   */
  protected abstract buildGroupByClause(): string;

  /**
   * Get the table name to query from.
   * Subclasses can override to implement dynamic table selection.
   * Default: events_core (lightweight table with truncated I/O)
   */
  protected getTableName(): string {
    return "events_core";
  }

  protected buildFromSection(): string {
    return `FROM ${this.getTableName()} e${this.buildSampleSection()}`;
  }

  protected renderWhereClause(clauses: string[]): string {
    return `WHERE ${clauses.join("\n  AND ")}`;
  }

  /**
   * Build the final query string
   */
  protected buildQuery(): string {
    const parts: string[] = [];

    // CTEs (WITH clause)
    const cteSection = this.buildCTESection();
    if (cteSection) {
      parts.push(cteSection);
    }

    // SELECT
    parts.push(this.buildSelectClause());

    // FROM - choose table based on data requirements
    parts.push(this.buildFromSection());

    // JOINs
    const joinSection = this.buildJoinSection();
    if (joinSection) {
      parts.push(joinSection);
    }

    // WHERE - add project_id filter automatically
    const allWhereClauses = [...this.whereClauses];
    if (this.projectId !== NoProjectId) {
      allWhereClauses.unshift("e.project_id = {projectId: String}");
      this.params.projectId = this.projectId;
    }

    if (allWhereClauses.length > 0) {
      parts.push(this.renderWhereClause(allWhereClauses));
    }

    // GROUP BY (only for aggregation queries)
    const groupBy = this.buildGroupByClause();
    if (groupBy) {
      parts.push(groupBy);
    }

    // HAVING (only for aggregation queries with post-agg filters)
    const havingSection = this.buildHavingSection();
    if (havingSection) {
      parts.push(havingSection);
    }

    // ORDER BY
    if (this.orderByClause) {
      parts.push(this.orderByClause);
    }

    // LIMIT
    const limitSection = this.buildLimitSection();
    if (limitSection) {
      parts.push(limitSection);
    }

    return parts.join("\n");
  }
}

/**
 * EventsQueryBuilder - A fluent query builder for events table queries
 *
 * When project_id is provided in the constructor it is automatically
 * added to the WHERE clause during build().
 *
 * @example
 * // Standard usage with automatic project_id filtering
 * const builder = new EventsQueryBuilder({ projectId: "my-project-id" })
 *   .selectFieldSet("base", "calculated")
 *   .selectIO(true, 1000)
 *   .whereRaw("span_id = {id: String}", { id: "abc123" })
 *   .orderBy("ORDER BY start_time DESC")
 *   .limit(100, 0);
 *
 * const { query, params } = builder.buildWithParams();
 *
 * @deprecated Use `getClickhouseKysely().selectFrom("events as e")` with `eventsRowFieldSelects` and `compileClickhouseQuery`.
 */
export class EventsQueryBuilder extends BaseEventsQueryBuilder {
  private latestSpanBounds?: { from?: number; to?: number };
  private ioFields:
    | { mode: "full" }
    | { mode: "truncated"; charLimit?: number }
    | { mode: "sizeCapped"; inlineChars: number; previewChars: number }
    | null = null;
  // Full (non-truncated) metadata values from events_full
  private metadataExpanded = false;
  private shouldForceFullTable = false;
  // Raw SELECT expressions for custom columns (e.g., from CTEs)
  private rawSelectExpressions: string[] = [];

  /**
   * Constructor
   * @param options.projectId - Project ID to automatically filter by, or NoProjectId to opt-out
   *
   * @example
   * // Explicit opt-out (use sparingly!)
   * const builder = new EventsQueryBuilder({ projectId: NoProjectId })
   *   .selectFieldSet("base")
   *   .whereRaw("span_id = {id: String}", { id: "abc123" });
   * // No project_id filter will be added
   */
  constructor(options: { projectId: string | NoProjectIdType }) {
    super(options);
  }

  /** Settles revisions inside the native period before row predicates or aggregation. */
  latestSpans(bounds: { from?: number; to?: number }): this {
    this.latestSpanBounds = bounds;
    return this;
  }

  protected override buildFromSection(): string {
    if (!this.latestSpanBounds) return super.buildFromSection();
    const conditions: string[] = [];
    if (this.projectId !== NoProjectId)
      conditions.push("e.project_id = {projectId: String}");
    for (const [bound, operator] of [
      ["from", ">="],
      ["to", "<="],
    ] as const) {
      const value = this.latestSpanBounds[bound];
      if (value === undefined) continue;
      const parameter = `agentLatest${bound}`;
      const { placeholder, value: boundValue } = bindUtcDateTimeParam(
        parameter,
        new Date(value),
      );
      this.params[parameter] = boundValue;
      conditions.push(`e.start_time ${operator} ${placeholder}`);
    }
    const sampleFactor =
      this.sampleRowCount === null
        ? ""
        : ", e._sample_factor AS _sample_factor";
    const strategy = EVENTS_LOGICAL_SPAN_STRATEGY;
    return [
      `FROM (SELECT e.*${sampleFactor}`,
      `FROM ${this.getTableName()} e${this.buildSampleSection()}`,
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "",
      `ORDER BY e.${strategy.version} DESC LIMIT 1 BY ${strategy.key.map((column) => `e.${column}`).join(", ")}) e`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  protected override renderWhereClause(clauses: string[]): string {
    if (!this.latestSpanBounds) return super.renderWhereClause(clauses);
    // Keep the complete filter as a column across the logical-span boundary;
    // ClickHouse 26.10 otherwise loses its header when folding tenant constants.
    return `WHERE materialize(${clauses.join("\n  AND ")})`;
  }

  /**
   * Select metadata with expanded (non-truncated) values from events_full.
   */
  selectMetadataExpanded(): this {
    this.metadataExpanded = true;
    this.selectFields.add("metadata");
    return this;
  }

  /**
   * Add raw SELECT expressions for custom columns (e.g., from CTEs).
   * These are appended after the field set columns.
   *
   * @param expressions - Raw SQL expressions to add to SELECT
   * @example
   * builder.selectRaw("s.scores_avg as scores_avg", "s.score_categories as score_categories")
   */
  selectRaw(...expressions: string[]): this {
    this.rawSelectExpressions.push(...expressions);

    return this;
  }

  /**
   * Add SELECT fields from predefined field sets
   */
  selectFieldSet(...setNames: Array<FieldSetName>): this {
    setNames
      .flatMap((s) => {
        return FIELD_SETS[s];
      })
      .forEach((s) => {
        this.selectFields.add(s);
      });
    return this;
  }

  /**
   * Add IO fields with optional truncation
   */
  selectIO(truncated = false, charLimit?: number): this {
    this.ioFields = truncated
      ? { mode: "truncated", charLimit }
      : { mode: "full" };
    return this;
  }

  /**
   * Add IO fields with a per-field size cap: fields whose full length is
   * within `inlineChars` come back whole; larger fields come back as a
   * `previewChars` head. True lengths are exposed as `input_length` /
   * `output_length` so callers can tell a preview from full content.
   * Metadata values are capped with the same policy. Reads events_full
   * (true lengths + full under-cap values).
   */
  selectIOWithSizeCap(inlineChars: number, previewChars: number): this {
    this.ioFields = { mode: "sizeCapped", inlineChars, previewChars };
    return this;
  }

  /**
   * Force queries to read from events_full instead of events_core.
   */
  forceFullTable(): this {
    this.shouldForceFullTable = true;
    return this;
  }

  /**
   * Build the SELECT clause for row-level queries
   */
  protected buildSelectClause(): string {
    // Build field expressions from field keys
    // Exclude fields that have custom handling (IO, metadata)
    const fieldsToExclude: string[] = [];
    if (this.ioFields) {
      fieldsToExclude.push("input", "output");
    }
    // Size-capped I/O caps metadata values too (custom SELECT expression below)
    if (this.ioFields?.mode === "sizeCapped") {
      fieldsToExclude.push("metadata");
    }

    const fieldExpressions = eventsFieldSelectExpressions(
      [...this.selectFields].filter((f) => !fieldsToExclude.includes(f)),
    );

    // Add I/O fields if configured
    // Note: needsFullTable() is responsible for choosing events_core/events_full (truncated vs full I/O)
    if (this.ioFields) {
      if (
        this.ioFields.mode === "truncated" &&
        this.ioFields.charLimit !== undefined
      ) {
        fieldExpressions.push(
          `leftUTF8(input, ${this.ioFields.charLimit}) as input, leftUTF8(output, ${this.ioFields.charLimit}) as output`,
        );
      } else if (this.ioFields.mode === "sizeCapped") {
        const { inlineChars, previewChars } = this.ioFields;
        // lengthUTF8() is computed inline instead of reading the materialized
        // input_length/output_length columns: the full value is read by this
        // select anyway, and not every deployment's events_full is guaranteed
        // to carry the materialized columns.
        fieldExpressions.push(
          `if(lengthUTF8(e.input) <= ${inlineChars}, e.input, leftUTF8(e.input, ${previewChars})) as input`,
          `if(lengthUTF8(e.output) <= ${inlineChars}, e.output, leftUTF8(e.output, ${previewChars})) as output`,
          `lengthUTF8(e.input) as input_length`,
          `lengthUTF8(e.output) as output_length`,
        );
      } else {
        fieldExpressions.push("input, output");
      }
    }

    // Size-capped metadata: same per-value policy as I/O, plus a truncation
    // flag and the shipped size so callers can budget and surface capping.
    // Mirrors the arrayReverse shape of the default metadata expression.
    if (
      this.ioFields?.mode === "sizeCapped" &&
      this.selectFields.has("metadata")
    ) {
      const { inlineChars, previewChars } = this.ioFields;
      fieldExpressions.push(
        `mapFromArrays(arrayReverse(e.metadata_names), arrayMap(v -> if(lengthUTF8(v) <= ${inlineChars}, v, leftUTF8(v, ${previewChars})), arrayReverse(e.metadata_values))) as metadata`,
        // The flag checks only each key's WINNING value. A duplicate key ships
        // both entries in the Map's JSON, and the client's JSON.parse keeps the
        // last textual duplicate — with the arrayReverse above that resolves to
        // the FIRST occurrence in the original arrays. A capped value that is
        // shadowed by a small winner must not raise the flag (verified against
        // ClickHouse + JSON.parse semantics).
        `arrayExists((v, i) -> lengthUTF8(v) > ${inlineChars} AND arrayFirstIndex(n -> n = e.metadata_names[i], e.metadata_names) = i, e.metadata_values, arrayEnumerate(e.metadata_values)) as metadata_truncated`,
        // Shipped metadata weight: every (capped) value counts, duplicates
        // included, because duplicates are physically in the response.
        `arraySum(arrayMap(v -> if(lengthUTF8(v) <= ${inlineChars}, lengthUTF8(v), ${previewChars}), e.metadata_values)) as metadata_length`,
      );
    }

    // Add raw SELECT expressions (e.g., from CTE joins)
    if (this.rawSelectExpressions.length > 0) {
      fieldExpressions.push(...this.rawSelectExpressions);
    }

    return `SELECT\n  ${fieldExpressions.join(",\n  ")}`;
  }

  /**
   * No GROUP BY for row-level queries
   */
  protected buildGroupByClause(): string {
    return "";
  }

  /**
   * Determine if query needs events_full table (full I/O and metadata).
   * - events_core: truncated I/O and metadata (faster for most queries)
   * - events_full: full I/O and metadata (when full data is needed)
   */
  private needsFullTable(): boolean {
    // Need full I/O? (anything but the truncated mode needs full data;
    // sizeCapped needs true lengths + full under-cap values)
    const needsFullIO =
      this.ioFields !== null && this.ioFields.mode !== "truncated";

    const needsFullMetadata =
      this.metadataExpanded && this.selectFields.has("metadata");

    return needsFullIO || needsFullMetadata || this.shouldForceFullTable;
  }

  /**
   * Get the output column aliases for the currently selected fields.
   * Used by buildEventsFullTableSplitQuery to construct explicit column
   * references instead of b.* (which breaks in ClickHouse JOINs when
   * joined CTEs have overlapping column names).
   */
  getSelectedAliases(): string[] {
    return [...this.selectFields]
      .filter(isEventsFieldKey)
      .map((fieldKey) => eventsFieldSelect(fieldKey).name);
  }

  /**
   * Get table name based on data requirements.
   * Uses events_full when full I/O or metadata expansion is needed.
   */
  protected override getTableName(): string {
    return this.needsFullTable() ? "events_full" : "events_core";
  }
}

/**
 * Schema describing what columns a CTE exposes
 */
export type CTESchema = string[];

/**
 * A CTE with its query, params, and exposed column names
 */
export interface CTEWithSchema {
  query: string;
  params: Record<string, any>;
  schema: CTESchema;
}

/**
 * Utility type to generate all valid column references from alias mappings.
 * For each alias, generates all possible column references like "alias.columnName".
 *
 * @example
 * type CTEs = { traces: ['id', 'name'], scores: ['trace_id', 'score'] }
 * type Aliases = { t: 'traces', s: 'scores' }
 * type Cols = AliasedColumns<CTEs, Aliases>
 * // Result: "t.id" | "t.name" | "s.trace_id" | "s.score"
 */
type AliasedColumns<
  RegisteredCTEs extends Record<string, string[]>,
  Aliases extends Record<string, keyof RegisteredCTEs>,
> = {
  [
    Alias in keyof Aliases
  ]: `${Alias & string}.${RegisteredCTEs[Aliases[Alias]][number]}`;
}[keyof Aliases];

/**
 * EventsAggregationQueryBuilder - A fluent query builder for aggregated events table queries
 *
 * This builder is specifically for aggregation queries (e.g., building traces from events).
 * It automatically includes GROUP BY trace_id, project_id and uses aggregation functions.
 *
 * @example
 * const builder = new EventsAggregationQueryBuilder({ projectId: "my-project-id" })
 *   .selectFieldSet("all")
 *   .withStartTimeFrom(startTimeFrom)
 *   .orderBy("ORDER BY timestamp DESC");
 *
 * const { query, params } = builder.buildWithParams();
 *
 * @deprecated Use `traceAggregationSelects` on the query AST.
 */
export class EventsAggregationQueryBuilder extends BaseEventsQueryBuilder {
  private truncated = true;

  constructor(options: { projectId: string }) {
    super(options);
  }

  /**
   * Set whether to use truncated I/O (events_core) or full I/O (events_full).
   * Default is true (truncated).
   */
  withTruncated(truncated: boolean): this {
    this.truncated = truncated;
    return this;
  }

  /**
   * Get table name based on truncated setting.
   * Uses events_full when full I/O is needed (truncated = false).
   */
  protected override getTableName(): string {
    return this.truncated ? "events_core" : "events_full";
  }

  /**
   * Add SELECT fields from predefined aggregation field sets
   */
  selectFieldSet(
    ...setNames: Array<keyof typeof AGGREGATION_FIELD_SETS>
  ): this {
    setNames
      .flatMap((s) => AGGREGATION_FIELD_SETS[s])
      .forEach((field) => this.selectFields.add(field));
    return this;
  }

  /**
   * Add trace ID filter
   */
  withTraceIds(traceIds?: string[]): this {
    return this.when(Boolean(traceIds && traceIds.length > 0), (b) =>
      b.whereRaw("trace_id IN ({traceIds: Array(String)})", { traceIds }),
    );
  }

  /**
   * Add start time filter with OBSERVATIONS_TO_TRACE_INTERVAL
   */
  withStartTimeFrom(startTimeFrom?: string | null): this {
    return this.when(Boolean(startTimeFrom), (b) =>
      b.whereRaw(
        `start_time >= {startTimeFrom: DateTime64(3)} - ${OBSERVATIONS_TO_TRACE_INTERVAL}`,
        { startTimeFrom },
      ),
    );
  }

  /**
   * Build the SELECT clause for aggregation queries
   */
  protected buildSelectClause(): string {
    const fieldExpressions = [...this.selectFields]
      .map((key) => {
        return TRACE_AGGREGATION_SQL[key as keyof typeof TRACE_AGGREGATION_SQL];
      })
      .filter(Boolean);
    return `SELECT\n  ${fieldExpressions.join(",\n  ")}`;
  }

  /**
   * Build the GROUP BY clause for trace aggregations
   */
  protected buildGroupByClause(): string {
    return "GROUP BY trace_id, project_id";
  }

  /**
   * Build with schema for use in CTEQueryBuilder.
   * Returns query, params, and list of column names this CTE exposes.
   */
  buildWithSchema(): CTEWithSchema {
    // Extract column names from selected fields
    const schema = [...this.selectFields].map((fieldKey) => {
      return fieldKey;
    });

    return {
      ...this.buildWithParams(),
      schema,
    };
  }
}

/**
 * Callers list the session fields they read, so no aggregate is computed and
 * shipped only to be dropped.
 */
export type SessionEventsFields<F extends SessionEventsField> = readonly [
  F,
  ...F[],
];

/**
 * Field sets for session aggregation queries
 */
export const SESSION_AGGREGATION_FIELD_SETS = {
  all: Object.keys(SESSION_AGGREGATION_SQL) as Array<
    keyof typeof SESSION_AGGREGATION_SQL
  >,
  base: Object.keys(SESSION_AGGREGATION_SQL).filter(
    (field) =>
      field !== "metadata_names" &&
      field !== "metadata_values" &&
      !["tool_names", "called_tool_names", "tool_calls_count"].includes(field),
  ) as Array<keyof typeof SESSION_AGGREGATION_SQL>,
  metadata: ["metadata_names", "metadata_values"],
  tools: ["tool_names", "called_tool_names", "tool_calls_count"],
} as const satisfies Record<
  string,
  ReadonlyArray<keyof typeof SESSION_AGGREGATION_SQL>
>;

/**
 * Every session field. Only for a CTE whose outer SELECT picks the columns;
 * ClickHouse drops the aggregates the outer query does not read.
 */
export const ALL_SESSION_EVENTS_FIELDS =
  SESSION_AGGREGATION_FIELD_SETS.base as unknown as SessionEventsFields<SessionEventsField>;

/**
 * EventsSessionAggregationQueryBuilder - A fluent query builder for session-level
 * aggregated events table queries.
 *
 * This builder aggregates events directly by session_id in a single step,
 * avoiding the two-step trace→session aggregation.
 *
 * @example
 * const builder = new EventsSessionAggregationQueryBuilder({ projectId: "my-project-id" })
 *   .selectFieldSet("all")
 *   .withSessionIds(["session-1", "session-2"])
 *   .withStartTimeFrom(startTimeFrom);
 *
 * const { query, params } = builder.buildWithParams();
 *
 * @deprecated Use `sessionAggregationSelects` on the query AST.
 */
export class EventsSessionAggregationQueryBuilder extends BaseEventsQueryBuilder {
  private fullTable = false;

  constructor(options: { projectId: string }) {
    super(options);
  }

  /**
   * Read events_full instead of events_core, e.g. when an outer filter is
   * sensitive to events_core's truncated metadata values.
   */
  withFullTable(fullTable: boolean): this {
    this.fullTable = fullTable;
    return this;
  }

  protected override getTableName(): string {
    return this.fullTable ? "events_full" : "events_core";
  }

  /**
   * Add SELECT fields from predefined session aggregation field sets
   */
  selectFieldSet(
    ...setNames: Array<keyof typeof SESSION_AGGREGATION_FIELD_SETS>
  ): this {
    setNames
      .flatMap((s) => SESSION_AGGREGATION_FIELD_SETS[s])
      .forEach((field) => this.selectFields.add(field));
    return this;
  }

  selectSessionFields(
    fields: ReadonlyArray<keyof typeof SESSION_AGGREGATION_SQL>,
  ): this {
    fields.forEach((field) => this.selectFields.add(field));
    return this;
  }

  /**
   * Add session ID filter
   */
  withSessionIds(sessionIds?: string[]): this {
    return this.when(Boolean(sessionIds && sessionIds.length > 0), (b) =>
      b.whereRaw("session_id IN ({sessionIds: Array(String)})", { sessionIds }),
    );
  }

  /**
   * Add start time filter with OBSERVATIONS_TO_TRACE_INTERVAL
   */
  withStartTimeFrom(startTimeFrom?: string | null): this {
    return this.when(Boolean(startTimeFrom), (b) =>
      b.whereRaw(
        `start_time >= {startTimeFrom: DateTime64(3)} - ${OBSERVATIONS_TO_TRACE_INTERVAL}`,
        { startTimeFrom },
      ),
    );
  }

  /**
   * Restricts the aggregation to sessions with at least one event matching a
   * row-level metadata condition over alias `m`. Sound for any condition the
   * caller re-applies to the aggregated metadata: that metadata comes from one
   * of the session's events in the same range, so a passing session always has
   * a matching event. Lets the metadata skip indices prune the subquery and the
   * session_id bloom filter prune the aggregation scan.
   */
  withMetadataSessionPrefilter(
    condition: ClickhouseFilter | null,
    startTimeFrom?: string | null,
  ): this {
    return this.when(Boolean(condition?.query.trim()), (b) =>
      b.whereRaw(
        `session_id IN (
          SELECT m.session_id
          FROM ${this.getTableName()} m
          WHERE m.project_id = {projectId: String}
            ${startTimeFrom ? `AND m.start_time >= {startTimeFrom: DateTime64(3)} - ${OBSERVATIONS_TO_TRACE_INTERVAL}` : ""}
            AND m.session_id != ''
            AND (${condition!.query})
        )`,
        { ...condition!.params, ...(startTimeFrom ? { startTimeFrom } : {}) },
      ),
    );
  }

  /**
   * Build the SELECT clause for session aggregation queries
   */
  protected buildSelectClause(): string {
    const fieldExpressions = [...this.selectFields]
      .map((key) => {
        return SESSION_AGGREGATION_SQL[
          key as keyof typeof SESSION_AGGREGATION_SQL
        ];
      })
      .filter(Boolean);
    return `SELECT\n  ${fieldExpressions.join(",\n  ")}`;
  }

  /**
   * Build the GROUP BY clause for session aggregations
   */
  protected buildGroupByClause(): string {
    return "GROUP BY session_id";
  }

  /**
   * Build with schema for use in CTEQueryBuilder.
   * Returns query, params, and list of column names this CTE exposes.
   */
  buildWithSchema(): CTEWithSchema {
    return {
      ...this.buildWithParams(),
      schema: [...this.selectFields],
    };
  }
}

/**
 * Query builder that composes CTEs with type-safe CTE name tracking.
 *
 * Generic type parameters:
 * - RegisteredCTEs: Maps CTE names to their column name arrays
 * - Aliases: Maps table aliases to CTE names
 *
 * @example
 * const builder = new CTEQueryBuilder()
 *   .withCTE('traces', { query: '...', params: {}, schema: ['id', 'name'] })
 *   .withCTE('scores', { query: '...', params: {}, schema: ['trace_id', 'score'] })
 *   .from('traces', 't')                              // Type-safe, adds 't' -> 'traces' mapping
 *   .leftJoin('scores', 's', 'ON s.trace_id = t.id')  // Type-safe, adds 's' -> 'scores' mapping
 *   .selectColumns('t.id', 't.name', 's.score')       // Type-safe column references
 *   .select('COUNT(*) as total')                      // Raw SQL expression
 *   .from('nonexistent', 'x');                        // Compile error - CTE not registered
 *
 * @deprecated Use Kysely `.with()`, or `defineView` + `fromView`.
 */
export class CTEQueryBuilder<
  RegisteredCTEs extends Record<string, CTESchema> = {},
  Aliases extends Record<string, keyof RegisteredCTEs> = {},
> extends AbstractQueryBuilder {
  private ctes: string[] = [];
  private cteSchemas: Map<string, CTESchema> = new Map();
  private joins: string[] = [];
  private selectExpressions: string[] = [];
  private fromClause = "";
  private fromAlias = "";
  private groupByClause = "";

  /**
   * Register a CTE with its schema
   * Returns a new builder type with the CTE name added to RegisteredCTEs.
   */
  withCTE<Name extends string, Schema extends CTESchema>(
    name: Name,
    cteWithSchema: CTEWithSchema & { schema: Schema },
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<RegisteredCTEs & Record<Name, Schema>, Aliases> {
    this.ctes.push(`${name} AS (${cteWithSchema.query})`);
    this.params = { ...this.params, ...cteWithSchema.params };
    this.cteSchemas.set(name, cteWithSchema.schema);
    // Type assertion needed because we're changing the type parameter
    return this as any;
  }

  /**
   * Convenience method to add a CTE from a builder with buildWithSchema()
   */
  withCTEFromBuilder<Name extends string>(
    name: Name,
    builder: { buildWithSchema(): CTEWithSchema },
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<
    RegisteredCTEs &
      Record<Name, ReturnType<typeof builder.buildWithSchema>["schema"]>,
    Aliases
  > {
    return this.withCTE(name, builder.buildWithSchema());
  }

  /**
   * Set the main FROM clause.
   * Only accepts CTE names that have been registered via withCTE().
   */
  from<Name extends keyof RegisteredCTEs & string, Alias extends string>(
    cteName: Name,
    alias: Alias,
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<RegisteredCTEs, Aliases & Record<Alias, Name>> {
    if (!this.cteSchemas.has(cteName)) {
      throw new Error(
        `CTE '${cteName}' not registered. Call withCTE('${cteName}', ...) first.`,
      );
    }
    this.fromClause = cteName;
    this.fromAlias = alias;
    // Type assertion needed because we're changing the type parameter
    return this as any;
  }

  /**
   * Add a JOIN of the specified kind.
   * Only accepts CTE names that have been registered via withCTE().
   */
  private join<
    Name extends keyof RegisteredCTEs & string,
    Alias extends string,
  >(
    kind: "LEFT" | "LEFT ANY" | "INNER",
    cteName: Name,
    alias: Alias,
    onClause: string,
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<RegisteredCTEs, Aliases & Record<Alias, Name>> {
    if (!this.cteSchemas.has(cteName)) {
      throw new Error(
        `CTE '${cteName}' not registered. Call withCTE('${cteName}', ...) first.`,
      );
    }
    this.joins.push(`${kind} JOIN ${cteName} ${alias} ${onClause}`);
    // Type assertion needed because we're changing the type parameter
    return this as any;
  }

  /**
   * Join another CTE.
   * Only accepts CTE names that have been registered via withCTE().
   */
  leftJoin<Name extends keyof RegisteredCTEs & string, Alias extends string>(
    cteName: Name,
    alias: Alias,
    onClause: string,
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<RegisteredCTEs, Aliases & Record<Alias, Name>> {
    this.join("LEFT", cteName, alias, onClause);
    return this as any;
  }

  /**
   * LEFT ANY join another CTE. `ANY` takes exactly one matching row from the
   * right side, avoiding the row fan-out a plain LEFT JOIN produces when the
   * right side has un-merged ReplacingMergeTree duplicates.
   * Only accepts CTE names that have been registered via withCTE().
   */
  leftAnyJoin<Name extends keyof RegisteredCTEs & string, Alias extends string>(
    cteName: Name,
    alias: Alias,
    onClause: string,
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<RegisteredCTEs, Aliases & Record<Alias, Name>> {
    this.join("LEFT ANY", cteName, alias, onClause);
    return this as any;
  }

  /**
   * Inner join another CTE.
   * Only accepts CTE names that have been registered via withCTE().
   */
  innerJoin<Name extends keyof RegisteredCTEs & string, Alias extends string>(
    cteName: Name,
    alias: Alias,
    onClause: string,
    // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  ): CTEQueryBuilder<RegisteredCTEs, Aliases & Record<Alias, Name>> {
    this.join("INNER", cteName, alias, onClause);
    return this as any;
  }

  /**
   * Add type-safe column references from registered CTEs.
   * Only accepts column references in the format "alias.columnName" where:
   * - alias is a registered table alias (from from() or leftJoin())
   * - columnName exists in that CTE's schema
   *
   * @example
   * builder
   *   .from('traces', 't')
   *   .leftJoin('scores', 's', 'ON s.trace_id = t.id')
   *   .selectColumns('t.id', 't.name', 's.score') // Type-safe
   *   .selectColumns('t.nonexistent')             // Compile error
   *   .selectColumns('x.id')                      // Compile error - 'x' not registered
   */
  selectColumns(
    ...columns: Array<AliasedColumns<RegisteredCTEs, Aliases>>
  ): this {
    this.selectExpressions.push(...columns);
    return this;
  }

  /**
   * Add raw SELECT expressions (for complex SQL, aggregations, aliases, etc.)
   * Not type-checked - use for expressions like "COUNT(*) as total" or "t.id || '-' || s.score as combined"
   * For type-safe column selection, use selectColumns() instead.
   *
   * @example
   * builder.select("COUNT(*) as total", "t.id || '-' || s.score as combined")
   */
  select(...expressions: string[]): this {
    this.selectExpressions.push(...expressions);
    return this;
  }

  /**
   * Add GROUP BY clause
   *
   * @example
   * builder.groupBy("t.project_id", "t.experiment_id")
   */
  groupBy(...columns: Array<AliasedColumns<RegisteredCTEs, Aliases>>): this {
    if (columns.length > 0) {
      this.groupByClause = columns.join(", ");
    }
    return this;
  }

  /**
   * Build the query
   */
  protected buildQuery(): string {
    if (!this.fromClause) {
      throw new Error(
        "No FROM clause set. Call from() to specify the main CTE.",
      );
    }
    if (this.selectExpressions.length === 0) {
      throw new Error("No SELECT expressions. Call select() to add columns.");
    }

    const parts: string[] = [];

    // CTEs
    if (this.ctes.length > 0) {
      parts.push(`WITH ${this.ctes.join(",\n")}`);
    }

    // SELECT
    parts.push(`SELECT\n  ${this.selectExpressions.join(",\n  ")}`);

    // FROM
    parts.push(`FROM ${this.fromClause} ${this.fromAlias}`);

    // JOINs
    if (this.joins.length > 0) {
      parts.push(this.joins.join("\n"));
    }

    // WHERE
    if (this.whereClauses.length > 0) {
      parts.push(`WHERE ${this.whereClauses.join("\n  AND ")}`);
    }

    // GROUP BY
    if (this.groupByClause) {
      parts.push(`GROUP BY ${this.groupByClause}`);
    }

    // HAVING
    const havingSection = this.buildHavingSection();
    if (havingSection) {
      parts.push(havingSection);
    }

    // ORDER BY
    if (this.orderByClause) {
      parts.push(this.orderByClause);
    }

    // LIMIT
    const limitSection = this.buildLimitSection();
    if (limitSection) {
      parts.push(limitSection);
    }

    return parts.join("\n");
  }
}

/**
 * Query builder for observation-level aggregation queries on events table.
 * Similar to EventsAggregationQueryBuilder but for grouping by observation columns.
 * Used for filter options queries.
 *
 * @example
 * const builder = new EventsAggQueryBuilder({
 *   projectId: "abc123",
 *   groupByColumn: "e.provided_model_name",
 *   selectExpression: "e.provided_model_name as name"
 * })
 *   .whereRaw("e.type = 'GENERATION'")
 *   .orderBy("ORDER BY count() DESC")
 *   .limit(1000, 0);
 *
 * @deprecated Use `.groupBy()` on `getClickhouseKysely().selectFrom("events as e")`.
 */
export class EventsAggQueryBuilder extends AbstractCTEQueryBuilder {
  private projectId: string;
  private groupByColumn: string;
  private selectExpression: string;

  constructor(options: {
    projectId: string;
    groupByColumn: string;
    selectExpression: string;
  }) {
    super();
    this.projectId = options.projectId;
    this.groupByColumn = options.groupByColumn;
    this.selectExpression = options.selectExpression;
    this.params.projectId = options.projectId;
  }

  /**
   * Build the final query
   */
  protected buildQuery(): string {
    const parts: string[] = [];

    // CTEs
    const cteSection = this.buildCTESection();
    if (cteSection) {
      parts.push(cteSection);
    }

    // SELECT
    parts.push(`SELECT ${this.selectExpression}`);

    // FROM - use events_core for reads (lightweight table with truncated I/O)
    parts.push(`FROM events_core e${this.buildSampleSection()}`);

    // JOINs
    const joinSection = this.buildJoinSection();
    if (joinSection) {
      parts.push(joinSection);
    }

    // WHERE - project_id filter added automatically
    const allWhereClauses = [
      "e.project_id = {projectId: String}",
      ...this.whereClauses,
    ];
    parts.push(`WHERE ${allWhereClauses.join("\n  AND ")}`);

    // GROUP BY
    parts.push(`GROUP BY ${this.groupByColumn}`);

    // HAVING
    const havingSection = this.buildHavingSection();
    if (havingSection) {
      parts.push(havingSection);
    }

    // ORDER BY
    if (this.orderByClause) {
      parts.push(this.orderByClause);
    }

    // LIMIT
    const limitSection = this.buildLimitSection();
    if (limitSection) {
      parts.push(limitSection);
    }

    return parts.join("\n");
  }
}

// ============================================================
// EXPERIMENTS AGGREGATION BUILDER
// ============================================================

/**
 * Field sets for experiment aggregation queries.
 */
const EXPERIMENTS_AGGREGATION_FIELD_SETS = {
  count: ["experiment_id"] as const,
  base: [
    "experiment_id",
    "experiment_name",
    "experiment_description",
    "experiment_dataset_id",
    "start_time",
    "item_count",
    "error_count",
    "prompts",
    "experiment_metadata",
  ] as const,
  publicApiSummary: [
    "experiment_id",
    "experiment_name",
    "experiment_description",
    "experiment_dataset_id",
    "start_time",
  ] as const,
  publicApiSummaryMetadata: ["experiment_metadata"] as const,
  datasetMetrics: [
    "experiment_id",
    "experiment_dataset_id",
    "start_time",
  ] as const,
} as const satisfies Record<
  string,
  ReadonlyArray<keyof typeof EXPERIMENT_AGGREGATION_SQL>
>;

export type ExperimentsAggregationFieldSetName =
  keyof typeof EXPERIMENTS_AGGREGATION_FIELD_SETS;

/**
 * ExperimentsAggregationQueryBuilder - Aggregates events by (experiment_id, project_id).
 */
export class ExperimentsAggregationQueryBuilder extends BaseEventsQueryBuilder {
  private selectedFieldSets: Set<ExperimentsAggregationFieldSetName> =
    new Set();
  private rawSelectExpressions: string[] = [];

  constructor(opts: { projectId: string }) {
    super({ projectId: opts.projectId });
  }

  /**
   * Add experiment IDs filter
   */
  withExperimentIds(experimentIds?: string[]): this {
    return this.when(Boolean(experimentIds && experimentIds.length > 0), (b) =>
      b.whereRaw("e.experiment_id IN ({experimentIds: Array(String)})", {
        experimentIds,
      }),
    );
  }

  /**
   * Add start time filter with OBSERVATIONS_TO_TRACE_INTERVAL.
   */
  withStartTimeFrom(startTimeFrom?: string | null): this {
    return this.when(Boolean(startTimeFrom), (b) =>
      b.whereRaw(
        `e.start_time >= {startTimeFrom: DateTime64(3)} - ${OBSERVATIONS_TO_TRACE_INTERVAL}`,
        { startTimeFrom },
      ),
    );
  }

  /**
   * Select a field set for the query output.
   * Use "count" for count queries, "base" for full row data.
   */
  selectFieldSet(...sets: ExperimentsAggregationFieldSetName[]): this {
    sets.forEach((s) => this.selectedFieldSets.add(s));
    return this;
  }

  /**
   * Add raw SELECT expressions (for score aggregations, custom columns, etc.)
   * These are appended after field set columns.
   */
  selectRaw(...expressions: string[]): this {
    this.rawSelectExpressions.push(...expressions);
    return this;
  }

  /**
   * Build the SELECT clause for experiment aggregation queries.
   */
  protected buildSelectClause(): string {
    const fields: string[] = [];

    // Add fields from selected field sets
    for (const setName of this.selectedFieldSets) {
      const fieldKeys = EXPERIMENTS_AGGREGATION_FIELD_SETS[setName];
      for (const key of fieldKeys) {
        const fieldExpr = EXPERIMENT_AGGREGATION_SQL[key];
        if (fieldExpr) {
          fields.push(fieldExpr);
        }
      }
    }

    // Add raw select expressions (e.g., score aggregations from CTE JOINs)
    fields.push(...this.rawSelectExpressions);

    return `SELECT\n  ${fields.join(",\n  ")}`;
  }

  /**
   * Build the GROUP BY clause for experiment aggregations.
   */
  protected buildGroupByClause(): string {
    return "GROUP BY e.project_id, e.experiment_id";
  }
}

/**
 * Build a CTE-based split query: filter/order on events_core, then fetch
 * IO and/or metadata from events_full only for matched rows.
 *
 * Returns a SplitQueryBuilder that callers can chain onto for additional
 * CTEs, JOINs, SELECTs, and ORDER BY.
 *
 * @example
 * buildEventsFullTableSplitQuery({ projectId, baseBuilder, includeIO: true, includeMetadata: true })
 *   .withCTE("scores_agg", { ...eventsScoresAggregation({ projectId }), schema: [] })
 *   .leftJoin("scores_agg", "s", "ON s.trace_id = b.trace_id AND s.observation_id = b.id")
 *   .select("s.scores_avg as scores_avg", "s.score_categories as score_categories")
 *   .orderBy("ORDER BY b.start_time DESC");
 *
 * @deprecated Select from the logical `events` table; the query AST routes it to `events_core` or `events_full`.
 */
export function buildEventsFullTableSplitQuery(opts: {
  projectId: string;
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  baseBuilder: EventsQueryBuilder;
  includeIO: boolean;
  includeMetadata: boolean;
}): SplitQueryBuilder {
  const { query: baseQuery, params: baseParams } =
    opts.baseBuilder.buildWithParams();

  // Build IO CTE: fetch full IO/metadata from events_full for matched rows.
  // Join key columns use _io_ prefix to avoid name clashes with base CTE
  // (ClickHouse excludes duplicate column names from b.* in JOINs).
  const ioSelectParts = [
    "e.span_id as _io_id",
    'e.trace_id as "_io_trace_id"',
    'e.start_time as "_io_start_time"',
  ];
  if (opts.includeIO) {
    ioSelectParts.push("e.input", "e.output");
  }
  if (opts.includeMetadata) {
    ioSelectParts.push(eventsFieldSelect("metadata").sql);
  }
  // The tuple semi-join alone cannot prune events_full's primary key (raw
  // start_time/trace_id vs the toStartOfMinute/xxHash32 key expressions), so
  // bound start_time to base's own matched range. Derived from base (not the
  // request filter) so it also tightens lookups that arrive without a time
  // filter, and the values are never re-serialized as params.
  //
  // Both bounds read one byte-identical (min, max) scalar subquery over base,
  // with .1/.2 applied outside. ClickHouse's scalar cache keys on subquery
  // text, so the identical text is evaluated once and base is scanned once for
  // both bounds.
  const ioBounds = "(SELECT (min(start_time), max(start_time)) FROM base)";
  const ioQuery = [
    `SELECT ${ioSelectParts.join(", ")}`,
    "FROM events_full e",
    "WHERE e.project_id = {projectId: String}",
    `AND e.start_time >= ${ioBounds}.1`,
    `AND e.start_time <= ${ioBounds}.2`,
    'AND (e.start_time, e.trace_id, e.span_id) IN (SELECT "start_time", "trace_id", id FROM base)',
  ].join("\n");

  // Compose final query using CTEQueryBuilder
  // oxlint-disable-next-line typescript/no-deprecated -- existing use of the legacy ClickHouse query layer
  const cteBuilder = new CTEQueryBuilder()
    .withCTE("base", {
      query: baseQuery,
      params: baseParams,
      schema: [] as string[],
    })
    .withCTE("io", {
      query: ioQuery,
      params: { projectId: opts.projectId },
      schema: [] as string[],
    })
    .from("base", "b")
    // LEFT ANY JOIN (not LEFT JOIN): the io CTE reads events_full, which can
    // hold un-merged ReplacingMergeTree duplicates. A plain LEFT JOIN would
    // fan out to N_base × N_io rows; ANY takes one matching io row per base row.
    .leftAnyJoin(
      "io",
      "i",
      'ON b."start_time" = i."_io_start_time" AND b."trace_id" = i."_io_trace_id" AND b.id = i._io_id',
    );

  // SELECT: explicit base columns (not b.* — ClickHouse excludes columns
  // from b.* that share names with joined CTEs, and b.col produces JSON
  // keys with the table prefix). Use "b.col as col" for clean JSON keys.
  const baseAliases = opts.baseBuilder.getSelectedAliases();
  cteBuilder.select(...baseAliases.map((a) => `b.${a} as ${a}`));
  if (opts.includeIO)
    cteBuilder.select("i.input as input", "i.output as output");
  if (opts.includeMetadata) cteBuilder.select("i.metadata as metadata");

  return cteBuilder as unknown as SplitQueryBuilder;
}
