# Tracing setup

## Surface and entry points

The first screen a project without traces sees on Traces, Observations and Events. Each page keeps its own `traces.hasTracingConfigured` check and, while it says no, renders `TracesOnboarding`, which mounts `ConnectedTracingSetup` with the page's name. Once the check says yes, the page renders its table, and `useFirstTraceReceived` decides whether the header shows "First trace received".

## Structure

- `TracingSetup`: the pure view. It takes the setup state, the keys state and one callback per action; it never fetches, stores or tracks, so every state is a story.
- `ConnectedTracingSetup`: the only impure part. Keys, visit memory, the remembered Open in tool, the clipboard, links and events.
- Components: one per folder, each with its story when it has states of its own. `ManualSetupLine` takes its question and links, so another setup can reuse the by-hand line.
- Pure functions with their tests: `tracingSetupReducer`, the key snippets per coding agent, the heading, the keys step's description.
- Constants: the coding agents (install steps, where each plugin reads its keys, and the last step that says what happens next), guide links, logos.
- Hooks: `useSetupKeys` (read the key list once, create on a pick) and `useFirstTraceReceived`.
- `useSetupVisitStore`: visit memory.

## External consumers

- The Open in feature owns the prompt, the Open in button and its hook. This feature only consumes it.
- The three pages import `ConnectedTracingSetup` (through `TracesOnboarding`), `useFirstTraceReceived` and `FirstTraceBadge`.

## State ownership

- Server data stays in tRPC: the key list (`projectApiKeys.byProjectId`, read once, only when the user may create keys) and key creation (`projectApiKeys.create`). A failed read is its own state, never "no keys". A path picked while the list is still loading waits for it inside the pick's handler, then creates the key if there is none.
- `useSetupVisitStore` owns, per project and until a reload: the setup's progress (path, agent, ticks, how the prompt left), the keys made in this visit with their secret, whether the setup was shown, and whether "first trace seen" went out. Progress changes go through its `dispatch`, which runs `tracingSetupReducer`; leaving the page and coming back shows the setup where it was, and switching back to a coding agent keeps the one picked.
- The remembered Open in tool lives in local storage (`useOpenInAgent`).
- Show secret is view state in the step components.

## Performance and stability

The page's 10-second check is the only polling, and it stays in the page. The setup subscribes to its own project's visit only, so a check answer re-renders the page, not the steps, unless the answer changed.

## Development context

The repo's frontend-large-feature-architecture, posthog-instrumentation (the events are typed in `tracingSetupAnalytics`) and storybook skills. The custom buttons (`ArrowButton`, `ActionPill`) are kept local on purpose until a design-system variant is agreed.
