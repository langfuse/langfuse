import { act, renderHook } from "@testing-library/react";
import { type PropsWithChildren } from "react";
import { beforeEach, describe, expect, it } from "vitest";
import { QueryParamProvider } from "use-query-params";
import { WindowHistoryAdapter } from "use-query-params/adapters/window";

import { useEnvironmentFilter } from "@/src/hooks/useEnvironmentFilter";

const PROJECT_ID = "project-1";
const STORAGE_KEY = `langfuse-environment-visibility-${PROJECT_ID}`;
const AVAILABLE = ["prod", "staging", "langfuse-eval"];

function Wrapper({ children }: PropsWithChildren) {
  return (
    <QueryParamProvider adapter={WindowHistoryAdapter}>
      {children}
    </QueryParamProvider>
  );
}

function storedMap() {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, boolean>) : null;
}

describe("useEnvironmentFilter", () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, "", "/");
  });

  it("treats a non-empty environments param as the visible set", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        prod: true,
        staging: false,
        "langfuse-eval": false,
      }),
    );
    window.history.replaceState(
      null,
      "",
      "/?environments=staging,langfuse-eval",
    );

    const { result } = renderHook(
      () => useEnvironmentFilter(AVAILABLE, PROJECT_ID),
      { wrapper: Wrapper },
    );

    expect(result.current.selectedEnvironments).toEqual([
      "staging",
      "langfuse-eval",
    ]);
  });

  it("falls back to the stored map and default visibility when the param is absent or empty", () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ prod: false, staging: true }),
    );
    const available = ["prod", "staging", "langfuse-eval", "dev"];

    const { result, rerender } = renderHook(
      () => useEnvironmentFilter(available, PROJECT_ID),
      { wrapper: Wrapper },
    );

    // staging is explicitly on, prod explicitly off, dev is visible by default,
    // and langfuse-* stays hidden unless the map says otherwise.
    expect(result.current.selectedEnvironments).toEqual(["staging", "dev"]);

    window.history.replaceState(null, "", "/?environments=");
    rerender();

    expect(result.current.selectedEnvironments).toEqual(["staging", "dev"]);
  });

  it("writes the sorted selection to the URL and the visibility map", () => {
    window.history.replaceState(null, "", "/?dateRange=7d");
    const { result } = renderHook(
      () => useEnvironmentFilter(AVAILABLE, PROJECT_ID),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.setSelectedEnvironments(["staging", "prod"]);
    });

    const params = new URLSearchParams(window.location.search);
    expect(params.get("environments")).toBe("prod,staging");
    expect(params.get("dateRange")).toBe("7d");
    expect(storedMap()).toEqual({
      prod: true,
      staging: true,
      "langfuse-eval": false,
    });
    expect(result.current.selectedEnvironments).toEqual(["prod", "staging"]);
  });

  it("removes the URL param when the selection is cleared and keeps every environment hidden", () => {
    window.history.replaceState(null, "", "/?environments=prod&dateRange=7d");
    const { result } = renderHook(
      () => useEnvironmentFilter(AVAILABLE, PROJECT_ID),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.setSelectedEnvironments([]);
    });

    const params = new URLSearchParams(window.location.search);
    expect(params.get("environments")).toBeNull();
    expect(params.get("dateRange")).toBe("7d");
    expect(storedMap()).toEqual({
      prod: false,
      staging: false,
      "langfuse-eval": false,
    });
    expect(result.current.selectedEnvironments).toEqual([]);
  });

  it("round-trips the empty environment name through the URL", () => {
    const available = ["", "prod", "a,b"];
    const { result } = renderHook(
      () => useEnvironmentFilter(available, PROJECT_ID),
      { wrapper: Wrapper },
    );

    act(() => {
      result.current.setSelectedEnvironments(["prod", ""]);
    });

    expect(
      new URLSearchParams(window.location.search).get("environments"),
    ).toBe("\\e,prod");
    expect(result.current.selectedEnvironments).toEqual(["", "prod"]);
    expect(storedMap()).toEqual({ "": true, prod: true, "a,b": false });

    act(() => {
      result.current.setSelectedEnvironments([""]);
    });

    expect(
      new URLSearchParams(window.location.search).get("environments"),
    ).toBe("\\e");
    expect(result.current.selectedEnvironments).toEqual([""]);

    act(() => {
      result.current.setSelectedEnvironments(["a,b"]);
    });

    expect(
      new URLSearchParams(window.location.search).get("environments"),
    ).toBe("a\\,b");
    expect(result.current.selectedEnvironments).toEqual(["a,b"]);
  });

  it("ignores environment names in the URL that are not available", () => {
    window.history.replaceState(null, "", "/?environments=prod,deleted");

    const { result } = renderHook(
      () => useEnvironmentFilter(["staging", "prod", "dev"], PROJECT_ID),
      { wrapper: Wrapper },
    );

    expect(result.current.selectedEnvironments).toEqual(["prod"]);
  });
});
