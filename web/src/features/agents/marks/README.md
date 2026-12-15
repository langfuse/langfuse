# Agent marks

Every agent in Langfuse gets a small mark: one of 8 shapes in one of 8 colours.
Design source: "Langfuse Agent Identity" canvas, board 36 (set) and 33/35 (badges).

## Files

- `svg/mark-01.svg` … `mark-08.svg`: the 8 shapes, 96×96 viewBox, drawn in `currentColor`.
- `agentMarks.ts`: shape data, the colour palette (light and dark), and `assignIdentity()`.
- `AgentMark.tsx`: React component that renders a mark at any size.

## How a mark is drawn

Each mark is circles (`nodes`) plus round-capped lines (`links`), merged by a small
"gooey" SVG filter (blur 3, then alpha threshold `22 -9`). The filter is what makes
nodes melt into links. Keep it; without it the shapes look like beads on sticks.
Some marks have a dot that stays separate on purpose.

## Colours

The 8 chart colours (`--chart-1` … `--chart-8`). Use the `dark` row in dark mode.

## Assignment

- When an agent is created, call `assignIdentity(agentId, existingIdentitiesInProject)`.
- It starts from a hash of the id, then skips marks/colours that are already used more
  than their fair share, and never repeats an exact mark + colour pair.
- **Store the result on the agent** (e.g. `{ mark: 3, color: 5 }`). It depends on the agents
  that already exist, so it must not be recomputed later.
- Users may override mark and colour.

## Sizes and places

| Place                                             | Size     |
| ------------------------------------------------- | -------- |
| Span rows in the trace tree, filter chips, badges | 16 px    |
| Trace header stack, tables                        | 24 px    |
| Agent page header, hover card                     | 32–48 px |

Badge (filter chip): 28 px tall, 6 px left padding, 6 px gap, 16 px mark, then the agent name.
Two variants: outline chip (default) and chip tinted with the agent colour at 10% (22% in dark).

## Don't

- Don't redesign existing UI around it; the mark sits where the robot icon / avatar sits today.
- Don't scale strokes manually; the paths are designed for the 96 viewBox and scale as a whole.
