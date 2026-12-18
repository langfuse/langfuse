# Code review

Review new or worsened code. Do not require unrelated legacy cleanup. New violations of team rules must be fixed before merge, even without a bug. Exceptions need explicit human approval.

A technical review or accepted convention exception does not replace [protected-branch approval](.agents/skills/git-workflow/references/protected-branches.md). Verify the latest-commit Bugbot/approver path or teammate approval and required human review of sensitive paths and public fork PRs before declaring merge readiness.

## References

Read the applicable `AGENTS.md` files and references below. Report unavailable references. This file overrides conflicting guidance for reviews.

- `backend-dev-guidelines` skill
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
- Reuse and extend existing functionality. Keep solutions simple. When flagging complexity, show a simpler alternative that meets the same requirements.
- Generally avoid new re-exports. When moving a module, update callers to import directly from its new location. If a temporary compatibility re-export is needed, link to the follow-up issue that tracks its removal.

### Components and state

- Use `web/src/components/design-system/` primitives and their styling rules. Add variants instead of custom `className` values.
- Keep variants of one component close to each other. Flag a new variant that changes the layout, the actions, or the interaction enough to be a different component. A small duplicated copy of markup is acceptable in that case. When the shared part is chrome around a specialized control, ask for a slot that styles the caller's element, as `InputControl` does with Radix `Slot`.
- Flag CSS selectors that cross component boundaries to style another component's descendants, regardless of the target: tags, classes, roles, data attributes, or other selectors. This includes plain CSS descendant and child combinators (`.parent .child`, `.parent > button`) and Tailwind descendant/child variants (`[&_button]:…`, `[&_.child]:…`, `[&_[data-state=active]]:…`, `[&_[role=tab]]:…`, `[&>span]:…`, `*:…`, `**:…`). For our own components, add or use component variants instead of reaching into their markup from outside. Allow cross-component selectors only when integrating with external libraries that offer no other styling option. Self-contained selectors styling markup owned by the same component are allowed, such as a `MarkdownRenderer` styling its rendered paragraphs with `> p`.
- Importing raw primitives (`@radix-ui/*`, cmdk, etc.) in feature code is an exception, only when the design system has no suitable option.
- Compose triggers and overlay content separately. Overlay owners manage content and open/close state, but must allow callers to supply or replace the trigger. Trigger components must not own the overlay content. Connect triggers through trigger props or controller callbacks rather than hard-coding a button inside the content component. Use `DialogController` for dialogs and follow the render-prop trigger APIs of `Tooltip` and `HoverCard` from the design system. Don't drive `DialogController` from outside open state (`isOpen` or `openCount` props, key remounts, or conditional mount plus `initialState`). Expose a dialog controller render prop that wraps the trigger. `initialState` is only for opening on mount from the URL or saved state. Support triggers nested inside child components by passing trigger props or callbacks—not overlay content.
- If a prop can be connected to behavior the component does not own, question exposing it. Prefer an API where the component owns that behavior, so the type leaves no way to wire the prop to something else. A tab menu is the example: the tab owns the menu, rather than taking `menu={{ open }}` for a caller to attach to an external menu. Keep the separate-trigger rule for reusable overlays whose caller chooses the trigger, such as `DialogController`, `Tooltip`, and `HoverCard`.
- Export one component per file. Match the filename to the component. If a component has a named props type, name it `<ComponentName>Props`. Inline props types are allowed; do not require extracting a named type.
- Name callback props that run before or after an internal action with explicit timing: `onBeforeExpand`, `onAfterCopy`, not ambiguous `onExpand` or `onCopy`. Reserve unqualified action callbacks for delegating the action to the caller, not notifying them around component-owned behavior.
- A component must be either controlled or uncontrolled; never add conditional support for both modes. When both APIs are needed, implement an uncontrolled wrapper that owns state and passes it to the controlled component; do not combine controlled props and internal fallback state in one component.
- Presentational components should generally own their markup and styling. Discourage arbitrary content-slot props typed as `React.ReactNode` or `React.ReactElement`; prefer structured, typed content props that let the component control presentation. Use ordinary `children` for natural composition, not as a workaround for component-owned content. Encourage headless components when their responsibility is reusable behavior, not presentation. For these non-presentational components, function-as-`children` and render-prop APIs (including `renderX` props) are valid ways to leave rendering to callers; do not require them to own presentation.
- Use a store when components share state.
- Allow short inline functions in JSX, including action handlers; prefer them when contextual type inference avoids restating complex parameter or return types. Discourage large inline functions that obscure the JSX structure; extract those into named functions.
- Use `react-hook-form` for forms.
- Do not use effects to compute derived state, handle user actions, or synchronize application state when rendering, event handlers, or an existing state owner can express the same behavior directly.
- Flag chained effects, effects or guards that keep state copies in step, and store or ref writes during render only when centralizing or deriving that state could plausibly remove them; name the store action, selector, or function that would. Effects for real external systems (subscriptions, DOM or browser APIs, timers, network sync) are fine; do not flag them.
- Allow narrowly scoped effects to synchronize with external systems: browser APIs, subscriptions, and imperative integrations. Require correct dependencies and cleanup. A focused lifecycle hook is valid abstraction, not inherently a hidden effect; moving avoidable state synchronization into a hook is not a fix.
- Allow `useLayoutEffect` for DOM measurement or layout correction that must happen before paint. Otherwise prefer `useEffect`. Check for feedback loops and unnecessary blocking work; neither hook is a violation by name alone.
- Before flagging an effect as avoidable, show a viable alternative preserving the required timing, updates, and cleanup. Do not demand a lifecycle rewrite without establishing that it works for the integration.
- Use the router for navigation. Preserve existing URL state and local/session storage settings.
- Follow the [error and success feedback guidelines](web/docs/error-feedback.md): prefer inline feedback over toasts, silence global error toasts when handling failures inline, and remove unused `toastOperations.ts` entries when dropping a toast.

### API errors

- All API routes, including tRPC procedures, must return HTTP status codes matching the failure. Invalid client input must return `400`, not `500`; use other appropriate `4xx` statuses for authentication, authorization, missing resources, and conflicts. Reserve `5xx` for unexpected server failures and infrastructure failures.
- Check error propagation through validation, services, and route handlers. Preserve known client-error classifications instead of wrapping them as generic internal errors. Cover relevant error paths with assertions on the resulting HTTP status, not just the error message. Do not classify every failure on a route as a client error.

### Control flow and files

- In `fns/` directories, use verb-led names for functions and match each filename to its exported function. For example, `formatNumber`, `parseTimestamp`, or `collectMetadataPaths`.
- Replace conditionals deeper than two levels with early returns.
- Handle every switch variant explicitly. Compare `.length` explicitly.
- Comments must add information beyond the name. Keep them terse, without commentary or speculation.
- Avoid file paths in Markdown and code comments. Refer to the relevant concept or symbol when possible; use just the filename if a file reference is needed. Include a path only when necessary to disambiguate or make an instruction work.
- In Markdown files only, do not hard-wrap prose paragraphs or list items; rely on editor soft wrapping. Preserve line breaks required by Markdown syntax. This rule does not apply to code comments or code blocks.

### Tests

- A test earns its place only when it is fast, uses few or no mocks, and fails without the change it accompanies.
- Flag tests that would pass without the fix: change-set checks that only assert a removed thing is gone, tautologies, and assertions on mocks only.
- Flag tests whose only assertion is that a mocked collaborator was called (e.g. `expect(mockFn).toHaveBeenCalledOnce()`) without checking arguments or an observable outcome.
- Flag brittle, mock-heavy UI click-through tests and Storybook stories that only render the fixed state, with no interaction or assertion, to prove a fix. Do not flag a focused Storybook test of the changed behavior.
- Test components only through Storybook. Use `.clienttest.ts` for frontend unit tests, not in-source tests. Keep backend and worker conventions.
- Flag duplicates of existing coverage, and multiple tests where one meaningful test is enough. Suggest which one to keep. One representative input per distinct contract or path, plus each boundary.
- Flag tests that hardcode limits, timeouts, or plan values copied from code when the test is not checking that value. Ask to import the constant instead. When the test pins a limit or boundary, keep an explicit expected value.
- Flag skipped or commented-out tests being added unless a TODO next to them names the ticket or the condition for bringing them back. The ticket is a public issue, not an internal id.
- Flag unrelated side fixes bundled into the PR.
- Do not ask for additional tests unless a specific behavior change is untested. Then ask for one focused test of that behavior.
- Remove regression tests when types, schemas, or deleted paths prevent the bug. Check that runtime inputs cannot bypass those protections.
- No dependencies on other tests, execution order, or another test's seeding.

### Security and performance

- Verify auth and RBAC on every changed read/write path. Check for bypasses and privilege escalation through roles, resource IDs, and tenant context. Upstream checks must cover every entry point.
- Elements containing customer data must use `ph-no-capture` to prevent capture by cloud session replay. Reuse protected renderers such as `JSONView` where appropriate. See `client-telemetry-privacy.md` in the `security-review` skill.
- Ingestion changes must not worsen throughput, latency, or resource cost per event, including downstream jobs and writes. Check per-event work, batching, concurrency, and backpressure. Compare changed execution under equivalent, representative loads: throughput, tail latency, CPU, memory, and I/O as relevant.
- ClickHouse queries must be fast at representative volumes and cardinalities. Follow the ClickHouse skill. Check schema and query plans; measure runtime, rows/bytes read, and peak memory, including broad supported filters. Tiny fixtures or cached results are insufficient.
- Build new ClickHouse reads with the query AST inside a shared repository function, run them with `queryClickhouseAst` (no lint disable), and call that function from web and worker. A new raw-SQL read or legacy query-builder import needs explicit human approval.
- Compare performance before/after; assess new queries against documented budgets. Do not invent budgets or results. Missing measurements require verification before merge, not an unsupported claim of safety or regression.

## Findings

- **Defect:** verified correctness, security, or performance problem, or harmful design with a concrete consequence. State impact and urgency from the evidence.
- **Convention:** new violation of an applicable team rule. State the rule and offending code; do not imply runtime harm without separate evidence.
- Defects and Convention findings require a fix before merge unless a human explicitly accepts them. Their shared merge requirement does not imply equal severity. Identify the category in each finding's title.
- **Nit:** useful but optional improvement beyond team rules. At most two.
- Omit preferences, speculation, duplicates, and mechanical failures reported by CI.

Before reporting, compare with the PR base and read callers, safeguards, and tests. Look for evidence that disproves the finding. Bugs need a reachable trigger and consequence, supported by code, a reproducer, test, or execution trace. Rule violations need the rule and offending code. State assumptions; separate measurements from estimates. Unresolved risks belong in verification questions, not assertions or Nits.

Put correctness, security, and performance risks first, ordered by impact and recoverability, then rule violations. Report serious pre-existing bugs separately; they do not block this PR. Prefer local fixes over redesigns.

Give each finding a short title, precise location, evidence, and fix or next check. Group repeated causes or rule violations. Report every Defect and Convention finding. Review generated code and dependency changes for bugs; fix their source.

On re-review, verify fixes and report newly verified Defect and Convention findings. Do not repeat resolved feedback or add Nits. End with unresolved questions and checks actually run. Say when there are no findings; do not claim that proves safety.
