# Before adding a new concept

A new concept is vocabulary others must then learn and maintain: a field on a
shared schema (Zod contract, declaration schema, queue payload, domain type), an
option or flag on a shared signature, an enum/status member, a branch in shared
code for one caller, an env toggle other features depend on, or a wrapper, layer,
or error type beside an existing one. Adding one looks local; owning one is
permanent. In `packages/shared` it becomes surface for `web`, `worker`, and `ee`.

Among designs you can show are correct, prefer in order:

1. a change confined to your own declaration or call site;
2. a new parameter every caller may set, with one meaning on every path;
3. a change to shared behavior for all existing callers;
4. any other new concept (usable by only some callers, or one others must learn
   to read the abstraction).

Correctness outranks every rung: a tidier design that returns wrong numbers is
the expensive one. A design leaning on an existing declaration inherits its
defects. The two rules below are the check you run first, not a prohibition;
cite them by name.

## Precedence

These are defaults when the shape is yours to choose. If someone explicitly asks
for a shape, say once what the cheaper formulation is and what theirs costs, then
build it; if they reaffirm, record the tradeoff in the PR. Framing inherited from
a ticket, handoff, or earlier draft ("a flag that…") is not an explicit
instruction; it is what these rules ask you to re-examine.

## `concept-reformulate-before-extending`

When a requirement does not fit existing vocabulary, first assume it was framed
around the first implementation you reached for. Restate the need in existing
vocabulary before concluding a concept is missing.

Tells (weigh together):

- The name describes the internals of the reading code rather than a choice the
  caller makes (`preAggregated`, `skipNormalization`, `useLegacyPath`).
  `explodeArray`, `pairExpand`, and `useFinal` name mechanisms callers genuinely
  choose between, so they belong.
- You cannot explain it without describing those internals.
- Exactly one caller uses it and no plausible second one exists.

Example: `toolCallInvocations` in `packages/shared/src/features/query/dataModel.ts`
expresses a per-tool count as the row-level
`countEqual(@@AGG1@@(observations.tool_call_names), calledToolNames)` with
`aggs: { agg1: "any" }`, instead of a new `preAggregated` declaration field that
would need two compiler branches. The same move applies to a queue payload field
the consumer can derive from the entity it loads, a service option restating a
condition the caller can check first, or a status naming a combination of
existing statuses.

Procedure: before adding the concept, name each existing concept you considered
and why it cannot express the need, in the plan and then the PR. Claiming nothing
needs adding is a claim about the caller's reach: name the path the requester
will use (UI control or API field, and its default). A capability reachable only
by hand-written JSON is missing.

When an existing option nearly works, name it and the exact case where it breaks.
A near miss is often a defect in that option (an unpinned grain, nullability, or
unit callers compensate for); fixing it can remove both the new concept and the
compensation. If the fix changes existing callers' results, surface that as its
own decision.

## `concept-no-exemption-options`

Do not add a concept whose job is to exempt one caller from an invariant the
shared code relies on.

Tells, in order of severity:

1. It means "do not apply your normal handling to me".
2. It is honored on only one code path, or only with a particular value of
   another argument (a hidden contract every caller sees in the signature).
3. The follow-up fix adds a second rule (validation, allow-list, UI restriction)
   to contain the first. This tell is decisive: the concept is wrong.

Extend the existing axis instead: `getObservationsFromEventsTableInternal` takes
`select: "count-with-unique-traces"`, not `includeUniqueTraceCount` honored only
with `select: "count"`. For a branch that skips shared handling for one
declaration, satisfy the invariant from the caller's side with the primitive
other callers use; if none exists, add a parameter with one meaning on every
path.

Narrowing shared behavior for every caller (removing a choice, tightening a
default) is not automatically cheaper: say whose results change and treat it as
a separate decision.
