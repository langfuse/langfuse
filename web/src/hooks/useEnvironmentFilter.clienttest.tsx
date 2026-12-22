import { useState, type ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  QueryParamProvider,
  type QueryParamAdapterComponent,
} from "use-query-params";
import { useEnvironmentFilter } from "./useEnvironmentFilter";

const STORAGE_KEY = "langfuse-environment-visibility-project";
const availableEnvironments = ["production", "staging"];

function setup(initialSearch = "", available = availableEnvironments) {
  let search = initialSearch;
  const Adapter: QueryParamAdapterComponent = ({ children }) => {
    const [location, setLocation] = useState({ search: initialSearch });
    search = location.search;
    return children({ location, replace: setLocation, push: setLocation });
  };
  const hook = renderHook(
    () => useEnvironmentFilter(available, "project"),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryParamProvider
          adapter={Adapter}
          options={{ enableBatching: true }}
        >
          {children}
        </QueryParamProvider>
      ),
    },
  );
  return { ...hook, getSearch: () => search };
}

function storedVisibility(): Record<string, boolean> {
  return JSON.parse(
    localStorage.getItem(STORAGE_KEY) ?? "{}",
  ) as Record<string, boolean>;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(cleanup);

describe("useEnvironmentFilter URL selection", () => {
  it("shows exactly the environments listed in the URL", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ production: false, staging: true }),
    );

    const { result } = setup("?environments=production");

    expect(result.current.selectedEnvironments).toEqual(["production"]);
  });

  it("drops URL entries for environments that no longer exist", () => {
    const { result } = setup("?environments=deleted,production");

    expect(result.current.selectedEnvironments).toEqual(["production"]);
  });

  it("keeps the empty environment alongside the others", () => {
    const { result } = setup("?environments=,production", [
      "",
      "production",
    ]);

    expect(result.current.selectedEnvironments).toEqual(["", "production"]);
  });

  it("falls back to the stored selection when every URL environment is gone", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ production: false, staging: true }),
    );

    expect(
      setup("?environments=deleted").result.current.selectedEnvironments,
    ).toEqual(["staging"]);
  });

  it("falls back to the stored selection without a param", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ production: false, staging: true }),
    );

    expect(setup("").result.current.selectedEnvironments).toEqual(["staging"]);
    expect(setup("?environments=").result.current.selectedEnvironments).toEqual(
      ["staging"],
    );
  });

  it("writes the selection to both the URL and localStorage", async () => {
    const { result, getSearch } = setup();

    act(() => result.current.setSelectedEnvironments(["production"]));

    await waitFor(() =>
      expect(new URLSearchParams(getSearch()).get("environments")).toBe(
        "production",
      ),
    );
    await waitFor(() =>
      expect(storedVisibility()).toEqual({
        production: true,
        staging: false,
      }),
    );
  });

  it("removes the param and hides every environment when cleared", async () => {
    const { result, getSearch } = setup("?environments=production");

    act(() => result.current.setSelectedEnvironments([]));

    await waitFor(() =>
      expect(new URLSearchParams(getSearch()).has("environments")).toBe(false),
    );
    await waitFor(() =>
      expect(storedVisibility()).toEqual({
        production: false,
        staging: false,
      }),
    );
  });
});
