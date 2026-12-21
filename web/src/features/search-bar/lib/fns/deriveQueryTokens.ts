import { type ComponentProps } from "react";
import { type QueryTokens } from "@/src/components/design-system/QueryTokens/QueryTokens";
import { QUERY_LABEL_COLORS } from "@/src/components/design-system/QueryTokens/QueryTokens.constants.pure";
import { type ScoreTypeContext } from "../adapter";
import {
  deriveComposerSegments,
  type ComposerSegment,
  type FilterSegment,
} from "../composer-segments";
import { type FieldRegistry } from "../fields";
import type { FilterNode } from "../ast";
import { indexOfOutsideQuotes, serialize } from "../langQ";
import { explainSegment } from "../explain";
import { deactivationReason } from "../../components/presentation";

type QueryToken = ComponentProps<typeof QueryTokens>["tokens"][number];
type TokenGroup = NonNullable<QueryToken["groups"]>[number];
type TokenPart = TokenGroup["parts"][number];
/** Applied keyed options that still filter results but need the user's attention. */
export type FilterValueWarning = {
  column: string;
  key: string;
  value: string;
  subject: string;
  predicate: string;
};
type FilterPresentation = Omit<FilterSegment, "kind">;
type FilterLayout = {
  fieldGroup: TokenGroup;
  valueGroup: TokenGroup;
  targetParts: TokenPart[];
  prefixTarget: boolean;
};
type ProjectionOptions = {
  draft: string;
  scoreTypes: ScoreTypeContext | undefined;
  registry: FieldRegistry;
  showDiagnostics: boolean;
  valueWarnings?: readonly FilterValueWarning[];
  fieldReason:
    | ((
        field: string,
        filter?: Pick<FilterNode, "op" | "quoted" | "values">,
      ) => string | null)
    | undefined;
  freeTextReason: string | null | undefined;
};

export function deriveQueryTokens(options: ProjectionOptions) {
  const { draft, scoreTypes, registry } = options;
  return deriveComposerSegments(draft, scoreTypes, registry).map((source) => {
    const token = baseTokenOf(source, options);
    const filter = filterSegmentOf(source);
    if (filter === undefined) return token;
    const layout = filterLayoutOf(filter);
    const subject = token.explanation?.subject ?? filter.displayField;
    const collection = valueCollection(filter, subject, layout);
    const field =
      (options.valueWarnings?.length ?? 0) > 0 && source.kind === "filter"
        ? registry.resolveField(filter.displayField)
        : null;
    const warning =
      field?.type === "keyedOptions"
        ? options.valueWarnings?.find(
            (item) =>
              item.column === field.column &&
              item.key === field.key &&
              filter.values.includes(item.value),
          )
        : undefined;
    return {
      ...token,
      ...(warning && {
        warning: {
          value: warning.value,
          replacement: withoutValue(filter, warning.value),
        },
        explanation: {
          subject: warning.subject,
          predicate:
            filter.values.length > 1
              ? `“${warning.value}” — ${warning.predicate}`
              : warning.predicate,
        },
      }),
      groups: [layout.fieldGroup, layout.valueGroup],
      ...(collection ? { collection } : {}),
    };
  });
}

// A comma list and a folded group have the same parsed values. Only the
// token's own negation belongs in its replacement; an outer NOT stays in place.
function withoutValue(filter: FilterPresentation, value: string) {
  const values = filter.values.filter((item) => item !== value);
  if (values.length === 0) return null;
  const expression = serialize({
    kind: "filter",
    key: filter.displayField,
    op: filter.op,
    valueOp: filter.valueOp,
    values,
  });
  return filter.negated ? `-${expression}` : expression;
}

function baseTokenOf(
  source: ComposerSegment,
  options: ProjectionOptions,
): QueryToken {
  return {
    id: source.id,
    from: source.from,
    to: source.to,
    raw: source.raw,
    editable: source.editable,
    kind:
      source.kind === "invalid" && !options.showDiagnostics
        ? "freeText"
        : source.kind,
    error: source.kind === "invalid" ? source.message : null,
    explanation: explainSegment(source, options.registry, options.draft),
    inactiveReason: deactivationReason(
      source,
      options.fieldReason,
      options.freeTextReason,
    ),
  };
}

function filterSegmentOf(
  source: ComposerSegment,
): FilterPresentation | undefined {
  if (source.kind === "filter") return source;
  if (source.kind === "invalid" && source.filter)
    return { ...source, ...source.filter };
  return undefined;
}

function filterLayoutOf(segment: FilterPresentation): FilterLayout {
  const raw = segment.target
    ? segment.raw.slice(0, segment.target.from) +
      segment.raw.slice(segment.target.to)
    : segment.raw;
  const dash = segment.negated ? "-" : "";
  const prefixTarget =
    segment.target !== undefined && segment.target.from <= dash.length;
  const targetParts: TokenPart[] = segment.target
    ? [
        {
          text: segment.raw.slice(segment.target.from, segment.target.to),
          tone: "target",
          color: (
            Object.keys(
              QUERY_LABEL_COLORS,
            ) as (keyof typeof QUERY_LABEL_COLORS)[]
          ).find((color) =>
            segment.target?.textClassName?.includes(`text-${color}-`),
          ),
        },
      ]
    : [];
  const body = segment.negated ? raw.slice(1) : raw;
  // A quoted metadata key may contain a colon that is not the separator.
  const colon = indexOfOutsideQuotes(body, ":");
  // A quoted value is a text match, even when it spells a number.
  const numeric =
    segment.quoted !== true &&
    segment.values.length > 0 &&
    segment.values.every((value) => /^-?\d+(\.\d+)?$/.test(value.trim()));
  return {
    prefixTarget,
    targetParts,
    fieldGroup: {
      noWrap: true,
      parts: [
        { text: dash, tone: "muted" },
        ...(prefixTarget ? targetParts : []),
        { text: segment.displayField, tone: "field" },
        { text: ":", tone: "muted" },
      ],
    },
    valueGroup: {
      noWrap: false,
      parts: [
        {
          text: colon === -1 ? "" : body.slice(colon + 1),
          tone: numeric ? "number" : "value",
        },
        ...(!prefixTarget ? targetParts : []),
      ],
    },
  };
}

function valueCollection(
  segment: FilterPresentation,
  subject: string,
  layout: FilterLayout,
): QueryToken["collection"] {
  if (segment.values.length < 2 || segment.collectionEditable === false)
    return undefined;
  let relation = "any of";
  if (segment.negated !== (segment.inheritedNegation ?? false))
    relation = "none of";
  else if (segment.valueOp === "and") relation = "all of";
  const from = indexOfOutsideQuotes(segment.raw, ":") + 1;
  let to =
    segment.target && !layout.prefixTarget
      ? segment.target.from
      : segment.raw.length;
  while (to > from && /\s/.test(segment.raw[to - 1]!)) to--;
  const raw = segment.raw.slice(from, to);
  const compact = segment.values.length > 2;
  if (!compact && (!raw.startsWith("(") || !raw.endsWith(")")))
    return undefined;
  const valueParts: TokenPart[] = [];
  if (relation !== "any of" && !segment.inheritedNegation)
    valueParts.push({
      text: `${relation === "all of" ? "all" : "none"} `,
      tone: "muted",
    });
  valueParts.push({ text: segment.values[0]!, tone: "value" });
  const groups: TokenGroup[] = [
    layout.fieldGroup,
    { noWrap: true, parts: valueParts },
  ];
  if (!layout.prefixTarget && segment.target)
    groups.push({
      noWrap: true,
      parts: [
        { text: segment.raw.slice(to, segment.target.from), tone: "muted" },
        ...layout.targetParts,
      ],
    });
  return {
    atom: {
      from: segment.from + from,
      to: segment.from + to,
      raw,
    },
    label: `${subject} ${relation} ${segment.values.length} values`,
    previewLabel: subject,
    previewDetail: `${relation.charAt(0).toUpperCase()}${relation.slice(1)} ${segment.values.length} values`,
    selection: relation === "none of" ? "excluded" : "included",
    values: segment.values,
    compact,
    groups,
  };
}
