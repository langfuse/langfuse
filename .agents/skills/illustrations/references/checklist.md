# Done checklist

Each line is pass or fail; tags say whether it applies to **drawings**,
**scenes**, or **both**. Run-length, frame-fill, single-hero, and clearance
rules are already covered by the client tests.

## Accessibility

- [ ] **drawing** `EmptyState.Title` and `EmptyState.Description` carry the
  meaning, and the title's `level` fits the page outline.
- [ ] **scene** With `a11y="described"`, the `aria-label` names what it shows,
  with its values, built from content rather than fixed text.
- [ ] **both** Nothing inside the svg takes focus or a click.
- [ ] **both** Infinite animations run only while the host is active
  (`data-host-active`) (WCAG 2.2.2).
- [ ] **both** Nothing flashes more than three times a second (WCAG 2.3.1).
- [ ] **scene** Status reads without colour: a tone always sits beside a value
  or label that says it.
- [ ] **scene** Meaningful lines and labels reach 3:1 against their face in both
  themes (WCAG 1.4.11); text uses `ink`, `ink-2`, `label`, or a status token,
  never `guide` or `line`.
- [ ] **both** Under emulated reduced motion it builds in the same order as
  fades and counters show final values.

## Motion

- [ ] **both** No `ease-in`; nothing grows from below `scale(0.8)`.
- [ ] **both** Hover and focus state comes only from `data-host-active`, never
  `:hover` or a `:global(...)` ancestor.

## Performance

- [ ] **both** Animations touch only transform, opacity, stroke-dash, the colour
  of a `flash`/`flashFill`, and `--illustration-press`/`--illustration-hover`;
  no layout properties.
- [ ] **scene** No React state changes per frame; counters write the text node
  (`useStepper`).
- [ ] **drawing** It is data in `designs.ts`, not a new component.
- [ ] **scene** Coordinates go through `round()` (two decimals at most).
- [ ] **both** No new filters, images, or fonts; the shared shadow blur is the
  only filter.
- [ ] **both** Playback goes through `usePlayback`.
- [ ] **drawing** The server render is the finished frame, sized by its
  `viewBox`, so nothing shifts on hydration.

## Responsiveness

- [ ] **drawing** Fits at every `EmptyState` size, `sm` to `xl`.
- [ ] **scene** Readable at 320 px; long content truncates at its `*_LIMITS`
  and the frame grows rather than overlapping.

## Style

- [ ] **both** Colours are `var(--illustration-*)` only; no hex.
- [ ] **drawing** Distinct from every sibling in `designs.ts`, and checked by
  eye at `xl`: floor outlines start clear of the hero's front edge.
- [ ] **scene** Text is `<text style={{ fontSize }}><SlotContent slot /></text>`.
- [ ] **both** Every CSS selector has a local class of its module.
- [ ] **both** Light and dark both checked.
