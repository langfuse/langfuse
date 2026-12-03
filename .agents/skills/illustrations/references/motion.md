# The motion

Motion explains what the object does; it is never decoration. The
choreography is the same everywhere:

1. The hero renders first and never leaves; a replay presses or recounts it,
   never clears it.
2. What exists emerges from the hero: face details in reading order, then the
   floor outward, later the farther a part is.
3. Wires and data lines draw out from the hero at an even pace.
4. Dashed outlines of what is still to come ghost in last.

Each step starts as the previous one lands. Drawing cues are computed from
geometry in `drawings/layout.ts`; never time a drawing by hand.

## Scene runs

- A replay first clears (faster than any entrance), then each part returns at
  its `--at` from `at()` in `engine/motion.ts`.
- Content-dependent motion uses generated keyframes (`packetKeyframes()`,
  `stepKeyframes()`, played with `play()`).
- Numbers count up with `CountUp`, text types with `TypeOut`; both format at the
  landing value's width so nothing grows past where it lands.
- A whole run fits in 3000 ms.

## Easing

Ease out (`--illustration-ease-out`) for entrances, linear for lines drawing,
`ease` for a colour flash, the shared springs for landings and the hover lift.
Never `ease-in`: it holds back the frames the eye is on. Appear from
`scale(0.8)` or more with opacity, never from nothing. Exits are quicker than
entrances (`--illustration-lift-for`, `--illustration-lift-ease`). Parts of one
object stagger 40 ms.

## Presets

Nothing auto-loops: anything that starts by itself ends within a run, and loops
run only while the host is active (pointer over it or keyboard focus in it; a
tap does not count). Keyboard focus lifts the hero but never replays it. Use
`subtle` (drawings) or `once` (scenes) on pages people return to; `hover`
replays on every pointer visit, so it suits a card hovered once, like an
onboarding step.

## Reduced motion

The same order as plain 240 ms fades: nothing moves, generated keyframes are off
(`--illustration-play: none`), counters and typed text show final values. Every
new animation gets its `prefers-reduced-motion: reduce` counterpart in the same
module.
