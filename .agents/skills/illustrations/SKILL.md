---
name: illustrations
description: |
  Use when drawing, composing, retiming, or reviewing a Langfuse illustration:
  empty-state drawings (`EmptyState.Illustration`, `SpotIllustration`) or
  product scenes (`LangfuseIllustration`).
---

# Illustrations

Both families share one engine in `web/src/components/illustrations/`.
Drawings are data in `drawings/designs.ts`; scenes live in `scenes/<name>/`.
Parts only scenes use (`Scene`, `useScene`, `keyframes.ts`, `Packet`, …) must
never be imported by the drawing path.

Read [references/style.md](references/style.md) and
[references/motion.md](references/motion.md) before drawing anything; every
illustration must look and move like its siblings.

## Using one

- Outside `EmptyState`, wrap the card or link in `<IllustrationHost>` so hover
  or keyboard focus anywhere on it activates the illustration.
- `LangfuseIllustration` `a11y`: `described` when the scene carries meaning,
  `decorative` when the text beside it already says what it shows. Drawings
  are always decorative.

## Route A: a new empty-state drawing

1. Draw the **empty version of the object** the area holds: one raised `block`
   hero for the thing that exists first, the rest flat around it, and `dashed`
   outlines for what has not arrived yet.
2. Add it to `DESIGNS` in plan units under a `/** what it shows */` comment.
   Keep all drawings in that one module: an empty state is first-paint content
   and must not wait on a chunk.
3. Run `Drawing.clienttest.ts`. Fix a clearance failure by moving the shape,
   never the threshold; a card the hero stands on by design gets
   `isLayered: true`.
4. Check it in Storybook at every size, in dark mode, and with reduced motion
   emulated: `iframe.html?id=playground-emptystate--default&args=drawing:<name>;size:sm`
   (then `md`, `lg`, `xl`; add `&globals=theme:dark`).

## Route B: a new product scene

1. Copy `scenes/observability/` as the template.
2. Keep `layout.ts` pure: named steps (`rowsOf`, `frameOf`, …) under one
   `layout<Name>(content, id)` that reads as a straight sequence and starts
   from `SCENE_FRAMES.<name>`.
3. `<Name>Scene.tsx` gets content, layout, and playback from `useScene` and
   renders `<Scene>` around its parts. No `useMemo` on content: callers pass it
   inline.
4. Register it in `SceneContent` and `SCENES` (`scenes/registry.ts`),
   `SCENE_FRAMES` (`scenes/frames.ts`), and `scenes/scenes.clienttest.ts`.
5. In `layout.clienttest.ts`, pin one golden of the default resting frame plus
   the rules only this scene has; generic truncation and run length are tested
   elsewhere.

Either route is done when [references/checklist.md](references/checklist.md)
passes and `pnpm --filter web run test-client src/components/illustrations` and
`pnpm --filter web run test-storybook` are green.
