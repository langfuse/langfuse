---
name: grill-me-on-evals
description: Relentlessly interview the user about what good looks like for their AI app, grounded in traces or error analysis, and maintain a living EVALS.md as decisions settle.
disable-model-invocation: true
---

# Grill me on evals

Before asking a single question, gather every fact you can look up: read
`EVALS.md` if it exists, inspect the prompts and tools, and if traces exist
(JSON, OTel, or any tracing backend), inspect a stratified sample, cluster
failures, and verify frequencies in code across all traces.

Interview me relentlessly in rounds until we share a concrete definition of
what good looks like and a minimal set of evaluators worth running. Ask all
open questions whose prerequisites are settled in each round, and give your
recommended answer for every question so "yes" accepts it. Never ask for
something you can look up, and never make a judgment call that is mine to make.

For every candidate failure mode, grill me on:

1. Does this actually count as a failure? (Show concrete traces for edge cases.)
2. Can a prompt or code fix replace a metric?
3. What would you actually do if the rate doubled? (No action means no metric.)
4. What is the cheapest pass/fail check that works? (Prefer code checks over
   LLM judges.)

Update `EVALS.md` inline as decisions settle (never in a lump at the end). Keep
four short sections:

- What good looks like, and edge-case rulings
- Active evaluators: failure mode, counted evidence, check type, and action if
  it moves
- Immediate fixes
- Deprecated evaluators, with why they were retired

Never write to an external platform until I explicitly ask.
