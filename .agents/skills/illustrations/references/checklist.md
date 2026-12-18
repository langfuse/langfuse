# Done checklist

Run every line that applies against the finished illustration; each is pass or fail. It is done when all of them pass.

## Accessibility

- [ ] With `a11y="described"`, one `role="img"` whose `aria-label` (from `layout.ariaLabel`) names what it shows, with its values, built from the content rather than written as fixed text; with `a11y="decorative"`, `aria-hidden` and no role.
- [ ] Nothing inside the svg takes focus or a click.
- [ ] Anything that starts by itself ends within the 3000 ms run; infinite animations run only while the host is active (`data-host-active`: a mouse or pen over it, or keyboard focus in it) (WCAG 2.2.2).
- [ ] Nothing flashes more than three times a second (WCAG 2.3.1).
- [ ] Status reads without colour: a pass or fail tone always sits beside a value or label that says it.
- [ ] Lines and labels that carry meaning reach 3:1 against their face in both themes (WCAG 1.4.11). Text uses `ink`, `ink-2`, `label` or a status token; `guide` and `line` are for outlines only.
- [ ] Under emulated reduced motion it builds in the same order as fades, and counters show final values.

## Motion

- [ ] Entrances ease out (`--illustration-ease-out`) and nothing uses `ease-in`; nothing grows from `scale(0)` (0.8 or more, with opacity).
- [ ] A clear is quicker than the entrance it makes room for, a lift settles quicker than it rises (`--illustration-lift-for` / `--illustration-lift-ease`), and parts of one object stagger 40 ms.
- [ ] Keyboard focus lifts the hero but never replays a run.
- [ ] Hover and focus state comes only from `data-host-active`, never `:hover` or a `:global(...)` ancestor, so touch never leaves it on.

## Performance

- [ ] Animations touch only transform, opacity, stroke-dash, the stroke or fill colour of a `flash` / `flashFill`, and the registered `--illustration-press` / `--illustration-hover`; no layout properties.
- [ ] No React state changes per frame; counters write the text node (`useStepper`).
- [ ] Coordinates are rounded (`round()`, 2 decimals at most).
- [ ] No new filters, images or fonts; the shared shadow blur is the only filter.
- [ ] Playback goes through `usePlayback` (one observer, disconnected after the entrance).
- [ ] Its defaults fill `SCENE_FRAMES.<name>`, so the placeholder shown while its code loads has the same size (`scenes.clienttest.ts`).

## Responsiveness

- [ ] It fills its parent's width and stays readable at 320 px; long content truncates at its `*_LIMITS` and the frame grows rather than overlapping, clipped to its own edge.

## Style

- [ ] Colours are `var(--illustration-*)` only; no hex.
- [ ] Exactly one hero.
- [ ] No component takes `className` or `style` props.
- [ ] Text is `<text style={{ fontSize }}><SlotContent slot /></text>`.
- [ ] Every CSS selector has a local class of its module.
- [ ] Light and dark both checked.
