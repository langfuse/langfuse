import { Fragment, useState, type ReactElement, type ReactNode } from "react";
import { type FilterState } from "@langfuse/shared";
import { expect } from "storybook/test";

import preview from "../preview";
import { CopyInput } from "../../src/components/design-system/fields/CopyInput/CopyInput.pure";
import { DateRangeInput } from "../../src/components/design-system/fields/DateRangeInput/DateRangeInput";
import { FilterInput } from "@/src/components/design-system/fields/FilterInput/FilterInput";
import { Input } from "../../src/components/design-system/fields/Input/Input";
import { ControlledSelectInput } from "../../src/components/design-system/fields/ControlledSelectInput/ControlledSelectInput";
import { MultiSelectInput } from "../../src/components/design-system/fields/MultiSelectInput/MultiSelectInput";
import { MultiSelectTagInput } from "../../src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";
import { PasswordInput } from "../../src/components/design-system/fields/PasswordInput/PasswordInput";
import {
  QueryInput,
  useQueryInputController,
} from "../../src/components/design-system/fields/QueryInput/QueryInput";
import { SearchInput } from "../../src/components/design-system/fields/SearchInput/SearchInput";
import { SelectInput } from "../../src/components/design-system/fields/SelectInput/SelectInput";

const meta = preview.meta({
  // Docs-only backing stories for Fields.mdx. Indexed for Canvas and
  // play tests, hidden from the sidebar.
  tags: ["!dev"],
});

const selectOptions = [
  { value: "one", label: "One" },
  { value: "two", label: "Two" },
];

function Field({
  name,
  label,
  children,
}: {
  name: string;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex w-44 flex-col gap-1">
      <span className="text-muted-foreground text-xs">{label}</span>
      <div data-form-control={name}>{children}</div>
    </div>
  );
}

function Row({
  name,
  children,
}: {
  name: string;
  children: ReactElement<{ label: string; name: string }>[];
}) {
  const fields = children.toSorted((a, b) =>
    a.props.label.localeCompare(b.props.label),
  );

  return (
    <div data-form-row={name} className="flex flex-wrap items-end gap-3">
      {fields.map((field) => (
        <Fragment key={field.props.name}>{field}</Fragment>
      ))}
    </div>
  );
}

function QueryField({ size }: { size: "default" | "large" }) {
  const controller = useQueryInputController();
  return (
    <QueryInput
      label="Query"
      value=""
      diagnostics={[]}
      tokens={[]}
      placeholder="Filter"
      size={size}
      onValueChange={() => undefined}
      onCommit={() => null}
      onRemoveToken={() => undefined}
      areEquivalent={() => true}
      controller={controller}
      completions={null}
    />
  );
}

function StandardControls() {
  const [filters, setFilters] = useState<FilterState>([]);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("one");
  const [multi, setMulti] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [selectOpen, setSelectOpen] = useState(false);
  const [asyncSearch, setAsyncSearch] = useState("");

  return (
    <Row name="standard">
      <Field name="async-select" label="ControlledSelectInput">
        <ControlledSelectInput
          openState={{ open: selectOpen, onOpenChange: setSelectOpen }}
          aria-label="Searchable select"
          value={
            selectOptions.find((option) => option.value === selected) ?? null
          }
          options={selectOptions}
          onValueChange={(option) => setSelected(option.value)}
          placeholder="Select"
          search={{
            placeholder: "Search",
            value: asyncSearch,
            onValueChange: setAsyncSearch,
          }}
        />
      </Field>
      <Field name="copy" label="CopyInput">
        <CopyInput
          aria-label="Copy value"
          value="langfuse"
          copyLabel="Copy"
          clipboard={{
            copy: async () => undefined,
            copyStatus: { kind: "idle" },
          }}
        />
      </Field>
      <Field name="date" label="DateRangeInput">
        <DateRangeInput
          value="7d"
          customValue="custom"
          presets={[{ value: "7d", label: "Last 7 days" }]}
          onPresetChange={() => undefined}
          onCustomChange={() => undefined}
        />
      </Field>
      <Field name="filter" label="FilterInput">
        <FilterInput
          width="full"
          columns={[
            { id: "name", name: "Name", type: "string", internal: "name" },
          ]}
          value={filters}
          onChange={setFilters}
        />
      </Field>
      <Field name="input" label="Input">
        <Input aria-label="Input" placeholder="Input" />
      </Field>
      <Field name="multiselect" label="MultiSelectInput">
        <MultiSelectInput
          aria-label="Multi select"
          value={multi}
          options={selectOptions}
          onValueChange={setMulti}
          placeholder="Select"
          selectedLabel="Selected"
          searchPlaceholder="Search"
          emptyMessage="None"
        />
      </Field>
      <Field name="tags" label="MultiSelectTagInput">
        <MultiSelectTagInput
          aria-label="Tags"
          value={tags}
          options={selectOptions}
          onValueChange={setTags}
          placeholder="Tags"
          searchPlaceholder="Search"
          emptyMessage="None"
        />
      </Field>
      <Field name="password" label="PasswordInput">
        <PasswordInput aria-label="Password" placeholder="Password" />
      </Field>
      <Field name="query" label="QueryInput">
        <QueryField size="default" />
      </Field>
      <Field name="search" label="SearchInput">
        <SearchInput
          value={query}
          onChange={setQuery}
          onSubmit={() => undefined}
          placeholder="Search"
        />
      </Field>
      <Field name="select" label="SelectInput">
        <SelectInput
          aria-label="Select"
          value={selected}
          options={selectOptions}
          onValueChange={setSelected}
          placeholder="Select"
        />
      </Field>
    </Row>
  );
}

function measuredHeight(row: Element, name: string) {
  const cell = row.querySelector(`[data-form-control="${name}"]`);
  const target = cell?.firstElementChild;
  if (!(target instanceof HTMLElement)) {
    throw new TypeError(`No control rendered for ${name}`);
  }
  return Math.round(target.getBoundingClientRect().height);
}

export const StandardSize = meta.story({
  name: "Standard size",
  render: () => <StandardControls />,
});

export const StandardHeight = meta.story({
  name: "(Test) Default heights match",
  render: () => <StandardControls />,
  play: async ({ canvasElement }) => {
    const row = canvasElement.querySelector('[data-form-row="standard"]');
    if (!row) throw new Error("Missing standard row");

    const names = [
      "input",
      "password",
      "copy",
      "search",
      "select",
      "multiselect",
      "date",
      "query",
      "tags",
      "async-select",
    ] as const;
    for (const name of names) {
      expect(measuredHeight(row, name), `${name} default height`).toBe(32);
    }
  },
});

export const LargeRow = meta.story({
  name: "Large size",
  render: function LargeGallery() {
    const [query, setQuery] = useState("");
    return (
      <Row name="large">
        <Field name="query" label="QueryInput large">
          <QueryField size="large" />
        </Field>
        <Field name="search" label="SearchInput large">
          <SearchInput
            value={query}
            onChange={setQuery}
            onSubmit={() => undefined}
            placeholder="Search"
            size="large"
          />
        </Field>
      </Row>
    );
  },
});
