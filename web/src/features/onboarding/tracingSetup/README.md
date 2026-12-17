# Tracing setup

## Surface and entry points

The first screen a project without traces sees on Traces, Observations and Events. Each page runs the `traces.hasTracingConfigured` check through `useTracingPageView` and, until it says yes, renders `TracesOnboarding`: the pure `TracingSetup` in its loading state while the check runs, then `ConnectedTracingSetup` with the page's name. A "no" from that check can take seconds on an older project, so after 1.2 s without an answer the setup shows anyway; the wait counts from when any tracing page first saw that project's check run, so moving between the three pages doesn't restart it. Until the check says no traces (or fails) the setup isn't counted as shown, so a table after it never says "First trace received"; "setup viewed" goes out then, or at a path picked before it, and `onboarding:tracing_setup_early_resolved` says how such an early setup ended: the table, no traces, or a failed check. Once the check says yes, the page renders its table, and `useFirstTraceReceived` decides whether the header says "First trace received" (`FirstTraceBadge`, beside the title) and offers one next step on the right of the title row (`ConnectedFirstTraceNextStep`): "Track your AI's quality", which opens the evaluator gallery; its hover card links to the academy's page on what to check. A click reads the project's model connections once; a project without one gets the app's model connection dialog first, and its save goes on to the gallery. The next step is offered only to people who can add a model connection (`llmApiKeys:create`), where evaluation isn't hidden from the navigation, on screens wider than a phone's (`useIsNextStepAllowed`, through `useFirstTraceReceived`, so what is offered and what "first trace seen" counts are one value); a click on it or its close hides it for the rest of the visit.

## Structure

- `TracingSetup`: the pure view. Loading, or the setup state, the keys state and one callback per action; it never fetches, stores or tracks, so every state is a story.
- `ConnectedTracingSetup`: the setup's only impure part. Keys, visit memory, the remembered Open in tool, the clipboard, links and events.
- `ConnectedFirstTraceNextStep`: the table side's impure part. Visit memory, the next step's events, the click's connection read, and the model connection dialog; `FirstTraceNextStep` is its pure pill.
- Components: one per folder, each with its story when it has states of its own. `ManualSetupLine` takes its question and links, so another setup can reuse the by-hand line.
- Pure functions with their tests: `tracingSetupReducer`, the key snippets per coding agent, the heading, the keys step's description.
- Constants: the coding agents (install steps, where each plugin reads its keys, and the last step that says what happens next), guide links, logos.
- Hooks: `useSetupKeys` (read the key list once, create on a pick), `useFirstTraceReceived` and `useIsNextStepAllowed`.
- `useSetupVisitStore`: visit memory.

## External consumers

- The Open in feature owns the prompt, the Open in button and its hook. This feature only consumes it.
- The three pages import `ConnectedTracingSetup` (through `TracesOnboarding`), `useFirstTraceReceived`, `FirstTraceBadge` and `ConnectedFirstTraceNextStep`.
- The public API feature's `CreateLLMApiKeyDialogController`: the next step opens the app's model connection dialog through it, and its `onAfterSave` takes a saved connection on to the gallery.

## State ownership

- Server data stays in tRPC: the key list (`projectApiKeys.byProjectId`, read once, only when the user may create keys) and key creation (`projectApiKeys.create`). A failed read is its own state, never "no keys". A path picked while the list is still loading waits for it inside the pick's handler, then creates the key if there is none.
- `useSetupVisitStore` owns, per project and until a reload: the setup's progress (path, agent, ticks, how the prompt left), the keys made in this visit with their secret, whether the setup was shown and whether "setup viewed" went out, when the first-trace check started (shared by the three pages until it answers), whether "first trace seen" went out, and whether the next step was dismissed. Progress changes go through its `dispatch`, which runs `tracingSetupReducer`; leaving the page and coming back shows the setup where it was, and switching back to a coding agent keeps the one picked.
- The remembered Open in tool lives in local storage (`useOpenInAgent`).
- Show secret is view state in the step components.

## Performance and stability

The page's 10-second check is the only polling, and it stays in the page's `useTracingPageView`. Loading is a state of `TracingSetup` and of the pieces of its first screen (the step strip, the two cards, their logo row and button), not a separate skeleton: the same elements draw their own words in transparent text over cap-high bars, so nothing moves when the choice arrives, and a story measures every block of the two against each other. The loading state never mounts the connected file, so a project with traces passing through the check reads no keys and sends no "setup viewed". The setup subscribes to its own project's visit only, so a check answer re-renders the page, not the steps, unless the answer changed.

## Development context

The repo's frontend-large-feature-architecture, posthog-instrumentation (the events are typed in `tracingSetupAnalytics`) and storybook skills. The custom buttons (`ArrowButton`, `ActionPill`) are kept local on purpose until a design-system variant is agreed.
