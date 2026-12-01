# The look

## Geometry

- Everything on the floor is laid out flat in plan units and drawn through the
  one projection in `engine/projection.ts`. Scale it to fit; never re-angle it.
- One hero per illustration: a raised `Block` whose top face carries the most
  important detail. It is the thing that exists first.
- Everything else lies flat: outlined cards, skeleton bars where text will go,
  status dots, chips, wires. Dashed means "not here yet".
- Frames grow from content (`fitViewBox`); never clip long text or extra rows.

## Drawing mechanics (empty states)

- Order `DESIGNS` as the sidebar lists app areas, then moments (`noResults`,
  `instrument`, `firstTrace`, `failedSpan`), then `fallback`. Within a drawing,
  list shapes in paint order, hero last.
- Read every sibling's `/** … */` line first; a new drawing needs its own hero
  object or composition (`automations` already owns a `POST` hero).
- `on` shapes use coordinates relative to the hero's top-left corner.
- The hero's sides hang 14 screen px under its face, hiding floor shapes in
  that footprint. Keep at least 6 px of air (aim for 8): in plan units, 20 below
  the face's bottom edge (22 for 8 px) or 7 beyond its right edge (9 for 8 px).
  Wires are exempt.
- A shape listed after a card and inside its rect enters (or ghosts in) with
  that card.
- Size chips with `chipWidth` from `engine/projection.ts`.
- Text is texture: chips and text read as shapes at `size="sm"`, so keep them
  to about seven characters (`v2`, `POST`, `09:41`).

## Strokes

Strokes are non-scaling; reuse the widths and dash patterns in the existing
CSS modules. Anything that marches loops on 99 units, a whole number of each
dash period.

## Colour

- Only `var(--illustration-*)` tokens, defined on `.root` in
  `engine/Scene.module.css`. A new role gets a new token there, plus a
  `:global(.dark) .root` value only when the light one does not carry over.
  Masks and gradient stops use the keywords `white` and `black`.
- A scene never keys on the frame's attributes (`data-accent`, `data-running`,
  `data-from`, the svg itself). Text on the hero reads an on-hero token with its
  own colour as fallback
  (`fill: var(--illustration-on-hero-ink, var(--illustration-ink-2))`); a part
  animating during a run takes the scene's class from `playback.runs`; a hero
  that is not a `Block` lifts by `--illustration-lifted`.

## Text

- 20 px in scenes, 16 px in drawings, set as `style={{ fontSize }}` on the
  `<text>`: the SVG attribute loses to the stylesheet.
- Labels go through `label()` (sentence case), identifiers through
  `identifier()` (verbatim), values through `formatValue()`; every slot has a
  `*_LIMITS` entry and renders through `SlotContent`.

## Backdrops

`grid` for empty states, `panel` where the illustration stands alone as a
picture, `none` inside a box that already has its own surface.
