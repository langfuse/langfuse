import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../.storybook/preview";
import type {
  BooleanKeyValueFilterEntry,
  KeyValueFilterEntry,
  NumericKeyValueFilterEntry,
  StringKeyValueFilterEntry,
} from "@/src/features/filters/hooks/useSidebarFilterState";
import { KeyValueFilterBuilder } from "./KeyValueFilterBuilder";

const meta = preview.meta({ component: KeyValueFilterBuilder });

export const Categorical = meta.story({
  args: {
    mode: "categorical",
    keyOptions: ["quality", "relevance", "helpfulness"],
    keyLevels: { quality: ["trace"], relevance: ["observation"] },
    availableValues: {
      quality: ["good", "average", "poor"],
      relevance: ["high", "medium", "low"],
      helpfulness: ["yes", "no"],
    },
    activeFilters: [{ key: "quality", operator: "any of", value: ["good"] }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<KeyValueFilterEntry[]>(
      args.activeFilters as KeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="categorical"
          keyOptions={args.keyOptions}
          keyLevels={args.keyLevels}
          availableValues={
            args.mode === "categorical" ? args.availableValues : {}
          }
          keyPlaceholder={args.keyPlaceholder}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
});

export const Numeric = meta.story({
  args: {
    mode: "numeric",
    keyOptions: ["accuracy", "latency", "cost"],
    activeFilters: [{ key: "accuracy", operator: ">=", value: 0.8 }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<NumericKeyValueFilterEntry[]>(
      args.activeFilters as NumericKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="numeric"
          keyOptions={args.keyOptions}
          keyLevels={args.keyLevels}
          keyPlaceholder={args.keyPlaceholder}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
});

export const Boolean = meta.story({
  args: {
    mode: "boolean",
    keyOptions: ["approved", "verified", "flagged"],
    activeFilters: [{ key: "approved", operator: "=", value: true }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<BooleanKeyValueFilterEntry[]>(
      args.activeFilters as BooleanKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="boolean"
          keyOptions={args.keyOptions}
          keyLevels={args.keyLevels}
          keyPlaceholder={args.keyPlaceholder}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
});

export const String = meta.story({
  args: {
    mode: "string",
    keyOptions: ["environment", "region", "user.id"],
    keyDetails: {
      environment: "string",
      region: "string",
      "user.id": "string",
    },
    valueOptions: {
      environment: ["production", "staging", "development"],
      region: ["us-east-1", "eu-west-1"],
    },
    activeFilters: [{ key: "environment", operator: "=", value: "production" }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<StringKeyValueFilterEntry[]>(
      args.activeFilters as StringKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="string"
          keyOptions={args.keyOptions}
          keyDetails={args.mode === "string" ? args.keyDetails : undefined}
          valueOptions={args.mode === "string" ? args.valueOptions : undefined}
          keyPlaceholder={args.keyPlaceholder}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
});

export const FreeFormKey = meta.story({
  args: {
    mode: "numeric",
    keyOptions: [],
    activeFilters: [{ key: "custom.metric", operator: ">=", value: 0.8 }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<NumericKeyValueFilterEntry[]>(
      args.activeFilters as NumericKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="numeric"
          keyOptions={args.keyOptions}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
});

export const Empty = meta.story({
  args: {
    mode: "string",
    keyOptions: ["region"],
    valueOptions: { region: ["eu", "us"] },
    activeFilters: [],
    onChange: fn(),
  },
});

export const TestObservedKeySuggestionPreservesValue = meta.story({
  name: "(Test) Observed Key Suggestion Preserves Value",
  args: {
    mode: "string",
    keyOptions: ["environment", "region"],
    keyDetails: { environment: "string", region: "string" },
    valueOptions: { environment: ["production"], region: ["eu", "us"] },
    activeFilters: [{ key: "re", operator: "=", value: "production" }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<StringKeyValueFilterEntry[]>(
      args.activeFilters as StringKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="string"
          keyOptions={args.keyOptions}
          keyDetails={args.mode === "string" ? args.keyDetails : undefined}
          valueOptions={args.mode === "string" ? args.valueOptions : undefined}
          activeFilters={filters}
          onChange={(nextFilters) => {
            setFilters(nextFilters);
            if (args.mode === "string") {
              args.onChange(nextFilters);
            }
          }}
        />
      </div>
    );
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const key = canvas.getByPlaceholderText("Key");

    await userEvent.click(key);
    await userEvent.keyboard("{ArrowDown}{Enter}");

    await expect(key).toHaveValue("region");
    await expect(canvas.getByPlaceholderText("Value")).toHaveValue(
      "production",
    );
    await expect(args.onChange).toHaveBeenCalledWith([
      { key: "region", operator: "=", value: "production" },
    ]);
  },
});

export const TestSessionReplayBlock = meta.story({
  name: "(Test) Session Replay Block",
  args: {
    mode: "string",
    keyOptions: ["region"],
    valueOptions: { region: ["eu", "us"] },
    activeFilters: [{ key: "region", operator: "=", value: "eu" }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<StringKeyValueFilterEntry[]>(
      args.activeFilters as StringKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="string"
          keyOptions={args.keyOptions}
          valueOptions={args.mode === "string" ? args.valueOptions : undefined}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const key = canvas.getByDisplayValue("region");
    const value = canvas.getByDisplayValue("eu");
    await expect(key.closest(".ph-no-capture")).not.toBeNull();
    await expect(value.closest(".ph-no-capture")).not.toBeNull();

    // A new row's key is empty, so observed keys are offered. The list is
    // portaled outside the builder, so that content needs its own block.
    await userEvent.click(
      canvas.getByRole("button", { name: "Add condition" }),
    );
    const draftKey = canvas.getAllByPlaceholderText("Key")[1];
    await userEvent.click(draftKey);
    const suggestion = await body.findByRole("option", { name: "region" });
    const suggestionBlock = suggestion.closest(".ph-no-capture");
    await expect(suggestionBlock).not.toBeNull();
    await expect(suggestionBlock).not.toContain(draftKey);
  },
});

export const TestReplacesFilledValue = meta.story({
  name: "(Test) Replaces a filled value",
  args: {
    mode: "string",
    keyOptions: ["kind"],
    valueOptions: { kind: ["AgentProfile", "ToolCall"] },
    activeFilters: [{ key: "kind", operator: "=", value: "AgentProfile" }],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<StringKeyValueFilterEntry[]>(
      args.activeFilters as StringKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="string"
          keyOptions={args.keyOptions}
          valueOptions={args.mode === "string" ? args.valueOptions : undefined}
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const value = canvas.getByDisplayValue("AgentProfile");

    await userEvent.click(value);
    await expect(
      body.queryByRole("option", { name: "AgentProfile" }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      await body.findByRole("option", { name: "ToolCall" }),
    );

    // The parent keeps the picked value. A press on that filled field offers
    // the other suggestion. The pick itself can land on the field once the
    // list closes, so this does not require the list to be shut in between.
    const filled = await canvas.findByDisplayValue("ToolCall");
    await userEvent.click(filled);
    await expect(
      await body.findByRole("option", { name: "AgentProfile" }),
    ).toBeInTheDocument();
    await expect(
      body.queryByRole("option", { name: "ToolCall" }),
    ).not.toBeInTheDocument();
  },
});

export const TestFlagsNonNumericValue = meta.story({
  name: "(Test) Flags a value that is not a number",
  args: {
    mode: "string",
    numericValues: true,
    activeFilters: [
      { key: "attempt", valueType: "number", operator: ">", value: "2" },
      { key: "zip", valueType: "number", operator: "=", value: "7" },
    ],
    onChange: fn(),
  },
  render: (args) => {
    const [filters, setFilters] = useState<StringKeyValueFilterEntry[]>(
      args.activeFilters as StringKeyValueFilterEntry[],
    );
    return (
      <div className="w-80">
        <KeyValueFilterBuilder
          mode="string"
          numericValues
          activeFilters={filters}
          onChange={setFilters}
        />
      </div>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const comparison = canvas.getByDisplayValue("2");
    const equality = canvas.getByDisplayValue("7");

    // The error shows once the input loses focus, not while typing.
    await userEvent.clear(comparison);
    await userEvent.type(comparison, "abc");
    await expect(
      canvas.queryByText("Expects a number"),
    ).not.toBeInTheDocument();
    await userEvent.click(canvasElement);
    await expect(canvas.getAllByText("Expects a number")).toHaveLength(1);
    await expect(comparison).toHaveAttribute("aria-invalid", "true");

    // Equality takes any finite number (`007` is 7) and flags anything else.
    await userEvent.clear(equality);
    await userEvent.type(equality, "007");
    await userEvent.click(canvasElement);
    await expect(canvas.getAllByText("Expects a number")).toHaveLength(1);
    await userEvent.clear(equality);
    await userEvent.type(equality, "7x");
    await userEvent.click(canvasElement);
    await expect(canvas.getAllByText("Expects a number")).toHaveLength(2);
    await expect(equality).toHaveAttribute("aria-invalid", "true");
  },
});
