---
area: Components and state
globs: ["web/**/*.ts{,x}"]
applies_when: A hook manages lifecycle work or effects, guards or render-time writes synchronize state.
keywords:
  - "useEffect"
  - "useLayoutEffect"
  - "setState"
  - "derived state"
  - "useRef"
  - "chained effects"
  - "state synchronization"
  - "addEventListener"
  - "setInterval"
  - "unsubscribe"
  - "getBoundingClientRect"
  - "before paint"
  - "effect cleanup"
lint: {"react/exhaustive-deps": "partial", "react/set-state-in-effect": "partial", "react/set-state-in-render": "partial"}
---

## Rule

Derive values during render, handle actions in event handlers and keep application state with one owner. Reserve effects for external synchronization.

## Guidance

A table displays a selection count. Copying it in an effect renders the old count first and schedules another render.

If multiple views need the count, expose a `selectCount` selector. Submit exports from the click handler rather than setting a flag and watching it in another effect.

When a single action, selector or function can preserve timing, updates and cleanup, use it instead of chained effects, guards that synchronize copies, or store or ref writes during render. Moving redundant synchronization into a hook still leaves two sources of truth.

## Example

### Invalid

```tsx
const [count, setCount] = useState(0);
useEffect(() => setCount(selectedIds.length), [selectedIds]);
```

### Valid

```tsx
const count = selectedIds.length;
```

## When this does not apply

Subscriptions, browser APIs, timers, network synchronization and imperative integrations can require effects. A focused lifecycle hook must declare its dependencies and clean up resources, including unsubscribing when the source changes.

Use `useLayoutEffect` for DOM measurement or layout correction that must precede paint. Otherwise prefer `useEffect`. Neither hook should cause feedback loops or block painting unnecessarily.
