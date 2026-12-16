// @vitest-environment node

import { describe, expect, it } from "vitest";
import {
  AGENT_NAME_KEYS,
  exactAgentOptions,
  isCappedFacetValue,
  mergeAgentNames,
  mergeExpandedAgentNames,
} from "./discovery";

describe("agent name discovery", () => {
  it("offers exact confirmed values once and excludes unresolved prefixes", () => {
    const prefix = "p".repeat(200);
    const names = [
      { name: "support" },
      { name: prefix },
      { name: "x".repeat(200) },
    ];
    expect(
      exactAgentOptions(
        names,
        new Map([
          [
            prefix,
            {
              status: "success",
              names: [{ name: prefix + " one" }, { name: prefix + " one" }],
            },
          ],
        ]),
      ),
    ).toEqual(["support", prefix + " one"]);
  });
  it("shows one card for overlapping confirmed names without summing sampled estimates", () => {
    const name = "Researcher ".repeat(25);
    expect(
      mergeExpandedAgentNames([
        { name, keys: [AGENT_NAME_KEYS[0]], estimate: 7 },
        { name, keys: [AGENT_NAME_KEYS[1]], estimate: 3, confirmed: true },
        { name: name.toLowerCase(), keys: [AGENT_NAME_KEYS[2]], estimate: 1 },
      ]),
    ).toEqual([
      {
        name,
        keys: [AGENT_NAME_KEYS[0], AGENT_NAME_KEYS[1]],
        estimate: 7,
        confirmed: true,
      },
      { name: name.toLowerCase(), keys: [AGENT_NAME_KEYS[2]], estimate: 1 },
    ]);
  });

  it("merges exact values across aliases and uses the largest sampled estimate", () => {
    const names = mergeAgentNames(
      [],
      [
        {
          key: AGENT_NAME_KEYS[0],
          values: [
            { value: "Policy desk", count: 20 },
            { value: "policy desk", count: 2 },
            { value: "", count: 50 },
          ],
        },
        {
          key: AGENT_NAME_KEYS[1],
          values: [
            { value: "Policy desk", count: 3 },
            { value: " Policy desk", count: 1 },
          ],
        },
        {
          key: AGENT_NAME_KEYS[2],
          values: [
            { value: "Policy desk", count: 16 },
            { value: " ", count: 1 },
          ],
        },
      ],
      false,
    );

    expect(names).toEqual([
      { name: "Policy desk", estimate: 20, keys: [...AGENT_NAME_KEYS] },
      { name: "policy desk", estimate: 2, keys: [AGENT_NAME_KEYS[0]] },
      { name: " Policy desk", estimate: 1, keys: [AGENT_NAME_KEYS[1]] },
      { name: " ", estimate: 1, keys: [AGENT_NAME_KEYS[2]] },
    ]);
  });

  it("keeps existing links in place during partial refresh and retires absent names only when settled", () => {
    const order = ["Researcher", "Retired", "Planner", "Researcher"];
    const facets = [
      {
        key: AGENT_NAME_KEYS[0],
        values: [
          { value: "Planner", count: 5 },
          { value: "New agent", count: 1 },
          { value: "Researcher", count: 8 },
        ],
      },
    ];

    expect(
      mergeAgentNames(order, facets, true).map((agent) => agent.name),
    ).toEqual(["Researcher", "Retired", "Planner", "New agent"]);
    expect(mergeAgentNames(order, facets, true)[1]).toEqual({
      name: "Retired",
      keys: [],
      estimate: null,
    });
    expect(
      mergeAgentNames(order, facets, false).map((agent) => agent.name),
    ).toEqual(["Researcher", "Planner", "New agent"]);
  });

  it("identifies a capped value by codepoints rather than UTF-16 length", () => {
    expect(isCappedFacetValue("🧭".repeat(200))).toBe(true);
    expect(isCappedFacetValue("🧭".repeat(199))).toBe(false);
    expect(isCappedFacetValue("a".repeat(201))).toBe(false);
  });
});
