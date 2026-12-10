import {
  isAppsTelemetryLocation,
  scrubAppQueryTelemetry,
  stripAppQueryParams,
} from "./appQueryTelemetry";

describe("app query telemetry privacy", () => {
  it("scrubs nested auth redirect state and excludes its Apps destination from Replay", () => {
    const sentinel = "PRIVATE-REDIRECT-SENTINEL";
    const app = `/project/p/apps/a/view?placementId=x&app_${sentinel}=${sentinel}&tab=summary`;
    const callback = `/auth/sign-in?callbackUrl=${encodeURIComponent(app)}&reason=expired`;
    const redirect = `/auth/sign-in?targetPath=${encodeURIComponent(callback)}&tab=signin`;
    const clean = new URL(
      stripAppQueryParams(redirect),
      "https://cloud.example",
    );
    expect(clean.searchParams.get("tab")).toBe("signin");
    const cleanCallback = new URL(clean.searchParams.get("targetPath")!, clean);
    expect(cleanCallback.searchParams.get("reason")).toBe("expired");
    expect(cleanCallback.searchParams.get("callbackUrl")).toBe(
      "/project/p/apps/a/view?placementId=x&tab=summary",
    );
    expect(stripAppQueryParams(redirect)).not.toContain(sentinel);
    expect(isAppsTelemetryLocation(redirect)).toBe(true);
    expect(
      isAppsTelemetryLocation(
        `/auth/sign-in?targetPath=${encodeURIComponent("/project/p/apps")}`,
      ),
    ).toBe(true);
    const ordinary = `/auth/sign-in?targetPath=${encodeURIComponent("/project/p/traces?tab=logs")}&tab=signin`;
    expect(stripAppQueryParams(ordinary)).toBe(ordinary);
    expect(isAppsTelemetryLocation(ordinary)).toBe(false);
    let deep = app;
    for (let depth = 0; depth < 8; depth++)
      deep = `/auth/sign-in?targetPath=${encodeURIComponent(deep)}&tab=signin`;
    expect(stripAppQueryParams(deep)).not.toContain(sentinel);
    expect(isAppsTelemetryLocation(deep)).toBe(true);
  });
  it("removes app-controlled keys and values from telemetry without changing unrelated URL state", () => {
    const sentinel = "PRIVATE-APP-SENTINEL";
    const url = `https://cloud.example/project/p/apps/a/view?placementId=x&app_${sentinel}=hidden&%61pp_selection=${sentinel}&tab=scores#details`;
    const expected =
      "https://cloud.example/project/p/apps/a/view?placementId=x&tab=scores#details";
    expect(stripAppQueryParams(url)).toBe(expected);
    expect(
      stripAppQueryParams("/traces?application=visible&tab=logs#app_help"),
    ).toBe("/traces?application=visible&tab=logs#app_help");
    const event = {
      properties: {
        $current_url: url,
        $referrer: url,
        $set_once: { $initial_current_url: url },
        $heatmap_data: { [url]: [{ x: 1 }], [expected]: [{ x: 2 }] },
      },
      breadcrumbs: [
        { category: "navigation", data: { from: url, to: "/traces?tab=logs" } },
      ],
      request: { url, query_string: `app_selection=${sentinel}&page=2` },
      requestRecord: {
        query_string: { [`app_${sentinel}`]: sentinel, tab: "logs" },
      },
      requestTuples: {
        query_string: [
          [`app_${sentinel}`, sentinel],
          ["tab", "logs"],
        ],
      },
    };
    const clean = scrubAppQueryTelemetry(event);
    expect(JSON.stringify(clean)).not.toContain(sentinel);
    expect(clean.properties.$current_url).toBe(expected);
    expect(clean.properties.$heatmap_data).toEqual({
      [expected]: [{ x: 1 }, { x: 2 }],
    });
    expect(clean.breadcrumbs[0]?.data.to).toBe("/traces?tab=logs");
    expect(clean.request.query_string).toBe("page=2");
    expect(clean.requestRecord.query_string).toEqual({ tab: "logs" });
    expect(clean.requestTuples.query_string).toEqual([["tab", "logs"]]);
    expect(event.properties.$current_url).toBe(url);
  });
});
