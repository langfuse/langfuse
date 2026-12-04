# Code review

Review new or worsened code. Do not require unrelated legacy cleanup. New violations of team rules must be fixed before merge, even without a bug. Exceptions need explicit human approval.

A technical review or accepted convention exception does not replace [protected-branch approval](.agents/skills/git-workflow/references/protected-branches.md). Verify the latest-commit Bugbot/approver path or teammate approval and required human review of sensitive paths and public fork PRs before declaring merge readiness.

## References

Read the applicable `AGENTS.md` files and references below. Report unavailable references. This file overrides conflicting guidance for reviews.

- `security-review` skill: auth, RBAC, tenant isolation, outbound requests, secrets, and telemetry
- `clickhouse-best-practices` skill
- `react-component-guidelines` skill and the design system README
- `frontend-large-feature-architecture` skill
- `storybook` skill
- `ARCHITECTURE_PRINCIPLES.md`

Use their technical rules, not their implementation or handoff workflows.

## Team rules

### Architecture

- One responsibility and abstraction level per function. The main export reads as a linear sequence of named calls. Extract dense branches, even if that adds lines.
- Group components, hooks, and helpers under `features/<feature>/`, not top-level folders grouped by kind.
- Return results instead of mutating inputs by default. In Rust, allow mutation of clearly owned state and explicit `&mut` output buffers or accumulators when it keeps the API clear or avoids unnecessary allocations and copies.
- Inject dependencies through constructors. Call ordinary helpers directly.
- Prefer reusing and extending existing functionality. When flagging complexity, show a simpler alternative that meets the same requirements.

### Components and state

- Use `web/src/components/design-system/` primitives and their styling rules. Add variants instead of custom `className` values.
- Keep variants of one component close to each other. Flag a new variant that changes the layout, the actions, or the interaction enough to be a different component; a small duplicated copy of markup is acceptable then. When the shared part is chrome around a specialized control, ask for a slot that styles the caller's element, as `InputControl` does with Radix `Slot`.
- Flag selectors that style another component's descendants from outside, whatever the target (tags, classes, roles, data attributes): CSS descendant and child combinators (`.parent .child`, `.parent > button`) and Tailwind variants such as `[&_button]:…`, `[&_[data-state=active]]:…`, `[&>span]:…`, `*:…`, `**:…`. For our components, add or use variants instead. Allow them only for external libraries with no other styling option, and for a component styling markup it owns (a `MarkdownRenderer` styling its paragraphs with `> p`).
- Importing raw primitives (`@radix-ui/*`, cmdk, etc.) in feature code is an exception, only when the design system has no suitable option.
- Overlay owners manage content and open/close state and let callers supply the trigger; support triggers nested in child components by passing trigger props or callbacks, not overlay content. Follow the render-prop trigger APIs of `DialogController`, `Tooltip`, and `HoverCard`. Don't drive `DialogController` from outside open state (`isOpen` or `openCount` props, key remounts, or conditional mount plus `initialState`); expose a controller render prop that wraps the trigger. `initialState` is only for opening on mount from the URL or saved state.
- If a prop can be connected to behavior the component does not own, question exposing it; prefer an API where the component owns that behavior. A tab owns its menu rather than taking `menu={{ open }}`. Keep the separate-trigger rule for reusable overlays whose caller chooses the trigger.
- A named props type is `<ComponentName>Props`. Inline props types are allowed; do not require extracting one.
- Name callback props that run before or after an internal action with explicit timing (`onBeforeExpand`, `onAfterCopy`, not `onExpand` or `onCopy`). Reserve unqualified action callbacks for delegating the action to the caller, not for notifying them around component-owned behavior.
- A component is either controlled or uncontrolled, never both conditionally. When both APIs are needed, an uncontrolled wrapper owns state and passes it to the controlled component.
- Presentational components own their markup and styling. Discourage arbitrary content-slot props typed as `React.ReactNode` or `React.ReactElement`; prefer structured, typed content props. Use `children` for natural composition, not as a workaround for component-owned content. Headless components whose job is reusable behavior may use function-as-`children` or `renderX` props.
- Use a store when components share state.
- Allow short inline functions in JSX, including action handlers, especially when contextual type inference avoids restating complex types. Extract large inline functions that obscure the JSX.
- Fetch data in custom hooks, not UI components. Use `react-hook-form` for forms.
- Do not use effects to derive state, handle user actions, or synchronize application state when rendering, event handlers, or an existing state owner can do it. Flag chained effects, effects or guards that keep state copies in step, and store or ref writes during render only when centralizing or deriving that state could plausibly remove them; name the store action, selector, or function that would.
- Effects for real external systems (subscriptions, DOM or browser APIs, timers, network sync, imperative integrations) are fine with correct dependencies and cleanup. A focused lifecycle hook is valid abstraction; moving avoidable state synchronization into a hook is not a fix. `useLayoutEffect` is for DOM measurement or layout correction before paint; check for feedback loops and blocking work, not the hook name.
- Before flagging an effect as avoidable, show a viable alternative that preserves the required timing, updates, and cleanup.
- Preserve existing URL state and local/session storage settings.

### API errors

- All API routes, including tRPC procedures, return HTTP status codes matching the failure: `400` for invalid client input, not `500`; other `4xx` for authentication, authorization, missing resources, and conflicts; `5xx` only for unexpected server and infrastructure failures.
- Check error propagation through validation, services, and route handlers. Preserve known client-error classifications instead of wrapping them as generic internal errors. Cover relevant error paths with assertions on the HTTP status, not just the message. Do not classify every failure on a route as a client error.

### Control flow and files

- Replace conditionals nested deeper than two levels with early returns or separate components. Handle every switch variant explicitly.
- Comments must add information beyond the name. Keep them terse, without commentary or speculation.
- Avoid file paths in Markdown and code comments. Refer to the concept or symbol, or just the filename; include a path only when needed to disambiguate or make an instruction work.
- In Markdown files only, do not hard-wrap prose paragraphs or list items; preserve line breaks Markdown syntax requires. This does not apply to code comments or code blocks.

### Tests

Apply the root `AGENTS.md` test and scope rules. In addition:

- Flag tests whose only assertion is that a mocked collaborator was called (`expect(mockFn).toHaveBeenCalledOnce()`) without checking arguments or an observable outcome.
- Flag Storybook stories that only render the fixed state, with no interaction or assertion, to prove a fix. Do not flag a focused Storybook test of the changed behavior.
- Test components through Storybook; frontend unit tests use `.clienttest.ts`. Keep backend and worker conventions.
- Flag duplicates of existing coverage and multiple tests where one meaningful test is enough; suggest which to keep. One representative input per distinct contract or path, plus each boundary.
- Do not ask for more tests unless a specific behavior change is untested; then ask for one focused test of it.
- Remove regression tests when types, schemas, or deleted paths prevent the bug, after checking that runtime inputs cannot bypass those protections.
- No dependencies on other tests, execution order, or another test's seeding.

### Security and performance

- Verify auth and RBAC on every changed read/write path. Check for bypasses and privilege escalation through roles, resource IDs, and tenant context. Upstream checks must cover every entry point.
- Elements containing customer data use `ph-no-capture` so cloud session replay cannot capture them. Reuse protected renderers such as `JSONView`. See `client-telemetry-privacy.md` in the `security-review` skill.
- Ingestion changes must not worsen throughput, latency, or resource cost per event, including downstream jobs and writes. Check per-event work, batching, concurrency, and backpressure, and compare throughput, tail latency, CPU, memory, and I/O under equivalent representative loads.
- ClickHouse queries must be fast at representative volumes and cardinalities. Follow the ClickHouse skill. Check schema and query plans; measure runtime, rows/bytes read, and peak memory, including broad supported filters. Tiny fixtures or cached results are insufficient.
- Compare performance before and after; assess new queries against documented budgets. Do not invent budgets or results. Missing measurements require verification before merge, not an unsupported claim of safety or regression.

## Findings

- **Defect:** verified correctness, security, or performance problem, or harmful design with a concrete consequence. State impact and urgency from the evidence.
- **Convention:** new violation of an applicable team rule. State the rule and offending code; do not imply runtime harm without separate evidence.
- Defects and Convention findings require a fix before merge unless a human explicitly accepts them; that shared requirement does not imply equal severity. Name the category in each finding's title.
- **Nit:** useful but optional improvement beyond team rules. At most two.
- Omit preferences, speculation, duplicates, and mechanical failures reported by CI.

Before reporting, compare with the PR base and read callers, safeguards, and tests. Look for evidence that disproves the finding. Bugs need a reachable trigger and consequence, supported by code, a reproducer, a test, or an execution trace. Rule violations need the rule and offending code. State assumptions; separate measurements from estimates. Unresolved risks belong in verification questions, not assertions or Nits.

Put correctness, security, and performance risks first, ordered by impact and recoverability, then rule violations. Report serious pre-existing bugs separately; they do not block this PR. Prefer local fixes over redesigns.

Give each finding a short title, precise location, evidence, and fix or next check. Group repeated causes or rule violations. Report every Defect and Convention finding. Review generated code and dependency changes for bugs; fix their source.

On re-review, verify fixes and report newly verified Defect and Convention findings. Do not repeat resolved feedback or add Nits. End with unresolved questions and checks actually run. Say when there are no findings; do not claim that proves safety.
