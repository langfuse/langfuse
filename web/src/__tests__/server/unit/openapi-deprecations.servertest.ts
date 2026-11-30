import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "yaml";

import {
  getFernTypeConstraints,
  getFernDeprecatedOperations,
  getFernDeprecatedProperties,
  type DeprecatedOperation,
} from "../../../../scripts/openapi/fern-deprecations";
import {
  deprecationNotice,
  stampDeprecations,
  stampTypeConstraints,
} from "../../../../scripts/openapi/stamp-deprecations";
import {
  DATASET_RUN_ITEMS_DEPRECATION,
  DATASET_RUNS_DEPRECATION,
  INGESTION_DEPRECATION,
  METRICS_DEPRECATION,
  OBSERVATIONS_V1_DEPRECATION,
  SCORES_DEPRECATION,
  SESSIONS_DEPRECATION,
  TRACES_DEPRECATION,
  V3_DELAY_NOTICE,
  V3_SUNSET_DATE,
  V3_SUNSET_HUMAN,
} from "@/src/features/public-api/server/deprecations";

type OpenApiOperation = {
  deprecated?: boolean;
  description?: string;
  security?: unknown;
};
type OpenApiSchema = {
  description?: string;
};
type OpenApiDocument = {
  paths: Record<string, Record<string, OpenApiOperation>>;
  components: {
    schemas: Record<string, OpenApiSchema>;
  };
};

const definitionDirectory = path.resolve(
  process.cwd(),
  "../fern/apis/server/definition",
);
const openApiPath = path.resolve(
  process.cwd(),
  "public/generated/api/openapi.yml",
);

const MESSAGE = "Use `GET /api/public/v2/observations?from=<from>` instead.";

/** Spec fixture in the shape `fern export` produces, aliased `security` included. */
const SPEC = `openapi: 3.0.1
paths:
  /api/public/traces:
    get:
      description: Get list of traces
      operationId: trace_list
      security: &ref_0
        - BasicAuth: []
    post:
      description: Create a trace
      operationId: trace_create
      security: *ref_0
  /api/public/sessions:
    get:
      description: >-
        Get sessions.


        Sessions group traces that belong to one conversation.
      operationId: sessions_list
      security: *ref_0
`;

function operations(
  entries: Array<[string, string, string]>,
): DeprecatedOperation[] {
  return entries.map(([method, endpointPath, message]) => ({
    method,
    endpointPath,
    message,
  }));
}

function parseSpec(source: string): OpenApiDocument {
  return parse(source, { maxAliasCount: -1 }) as OpenApiDocument;
}

function withDefinition(
  files: Record<string, string>,
  assertions: (directory: string) => void,
) {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), "fern-deprecations-"),
  );

  try {
    for (const [name, contents] of Object.entries(files)) {
      const filePath = path.join(directory, name);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, contents);
    }
    assertions(directory);
  } finally {
    fs.rmSync(directory, { recursive: true });
  }
}

describe("OpenAPI deprecations", () => {
  it("publishes numeric versions at the root of each supported widget variant", () => {
    const { schemas } = parseSpec(
      fs.readFileSync(openApiPath, "utf8"),
    ).components;
    expect(schemas.unstableWidgetDefinitionVersion).toMatchObject({
      type: "integer",
      enum: [1],
    });
    expect(schemas.unstableWidgetDefinitionVersion2).toMatchObject({
      type: "integer",
      enum: [2],
    });
    expect(schemas.unstableWidgetDefinition).toMatchObject({
      oneOf: [
        { $ref: "#/components/schemas/unstableMultiQueryWidget" },
        { $ref: "#/components/schemas/unstableLegacyMultiQueryWidget" },
        { $ref: "#/components/schemas/unstableMarkdownWidget" },
      ],
    });
    for (const [name, versionType] of [
      ["unstableMultiQueryWidget", "unstableWidgetDefinitionVersion2"],
      ["unstableLegacyMultiQueryWidget", "unstableWidgetDefinitionVersion"],
      ["unstableMarkdownWidget", "unstableWidgetDefinitionVersion"],
    ] as const) {
      expect(schemas[name]).toMatchObject({
        required: expect.arrayContaining(["version", "kind", "config"]),
        properties: {
          version: { $ref: `#/components/schemas/${versionType}` },
        },
      });
    }
  });
  it("finds deprecated named-type and inline-request properties", () => {
    withDefinition(
      {
        "api.yml": "base-path: /api\n",
        "keys.yml": `types:
  Key:
    properties:
      oldLabel:
        type: optional<string>
        availability: deprecated
      label: optional<string>
service:
  base-path: /admin
  endpoints:
    create:
      method: POST
      path: /keys
      request:
        name: CreateKeyRequest
        body:
          properties:
            oldLabel:
              type: optional<string>
              availability:
                status: deprecated
            label: optional<string>
`,
        "unstable/dashboards.yml": `types:
  Definition:
    extra-properties: false
    properties:
      widgets:
        type: list<string>
        availability: deprecated
`,
      },
      (directory) => {
        expect(getFernDeprecatedProperties(directory)).toEqual([
          ["components", "schemas", "Key", "properties", "oldLabel"],
          [
            "paths",
            "/api/admin/keys",
            "post",
            "requestBody",
            "content",
            "application/json",
            "schema",
            "properties",
            "oldLabel",
          ],
          [
            "components",
            "schemas",
            "unstableDefinition",
            "properties",
            "widgets",
          ],
        ]);
        const source = `${SPEC}components:\n  schemas:\n    unstableDefinition:\n      properties:\n        widgets:\n          type: array\n`;
        const nested = getFernDeprecatedProperties(directory).filter(
          (property) => property[2] === "unstableDefinition",
        );
        const closed = stampTypeConstraints(
          source,
          getFernTypeConstraints(directory),
        );
        const stamped = stampDeprecations(closed, [], nested);
        expect(
          parse(stamped).components.schemas.unstableDefinition
            .additionalProperties,
        ).toBe(false);
        expect(
          parse(stamped).components.schemas.unstableDefinition.properties
            .widgets.deprecated,
        ).toBe(true);
      },
    );
  });

  it("stamps property deprecations without changing their descriptions", () => {
    const source = `${SPEC}components:\n  schemas:\n    Key:\n      properties:\n        oldLabel:\n          type: string\n          description: Use label instead.\n        label:\n          type: string\n`;
    const properties = [
      ["components", "schemas", "Key", "properties", "oldLabel"],
    ];
    const stamped = stampDeprecations(source, [], properties);
    const schemas = parse(stamped).components.schemas;

    expect(schemas.Key.properties.oldLabel).toEqual({
      type: "string",
      description: "Use label instead.",
      deprecated: true,
    });
    expect(schemas.Key.properties.label).toEqual({ type: "string" });
    expect(stampDeprecations(stamped, [], properties)).toBe(stamped);
  });

  it("matches the deprecated endpoints in the Fern definitions", () => {
    const openApi = parseSpec(fs.readFileSync(openApiPath, "utf8"));
    const openApiDeprecatedOperations = Object.entries(openApi.paths).flatMap(
      ([endpointPath, pathItem]) =>
        Object.entries(pathItem).flatMap(([method, operation]) =>
          operation.deprecated ? [`${method} ${endpointPath}`] : [],
        ),
    );

    expect(openApiDeprecatedOperations.sort()).toEqual(
      getFernDeprecatedOperations(definitionDirectory)
        .map(({ method, endpointPath }) => `${method} ${endpointPath}`)
        .sort(),
    );
  });

  // Score writes are the successor the ingestion sunset message points at, so
  // deprecating them would contradict that guidance.
  it("keeps the score write endpoint free of a deprecation", () => {
    const openApi = parseSpec(fs.readFileSync(openApiPath, "utf8"));
    const scoreCreate = openApi.paths["/api/public/scores"].post;

    expect(scoreCreate.deprecated).toBeUndefined();
    expect(scoreCreate.description ?? "").not.toContain("Deprecated:");
  });

  it("carries every Fern deprecation message into the operation description", () => {
    const openApi = parseSpec(fs.readFileSync(openApiPath, "utf8"));

    for (const { method, endpointPath, message } of getFernDeprecatedOperations(
      definitionDirectory,
    )) {
      expect(
        openApi.paths[endpointPath][method].description,
        `${method.toUpperCase()} ${endpointPath}`,
      ).toContain(deprecationNotice(message));
    }
  });

  it("states the runtime sunset date in every Fern deprecation message", () => {
    for (const { method, endpointPath, message } of getFernDeprecatedOperations(
      definitionDirectory,
    )) {
      const operation = `${method.toUpperCase()} ${endpointPath}`;

      expect(message, operation).toContain(
        `removed this endpoint on ${V3_SUNSET_HUMAN}`,
      );
    }
  });

  // The date is a Cloud commitment; self-hosted is not bound by it.
  it("scopes every sunset message to Langfuse Cloud", () => {
    for (const { method, endpointPath, message } of getFernDeprecatedOperations(
      definitionDirectory,
    )) {
      const operation = `${method.toUpperCase()} ${endpointPath}`;
      expect(message, operation).toContain("On Langfuse Cloud,");
      expect(message, operation).toContain(
        "Self-hosted deployments are unaffected",
      );
    }
  });

  it("keeps the human-readable sunset date in sync with the machine-readable one", () => {
    expect(
      new Date(`${V3_SUNSET_DATE}T00:00:00Z`).toLocaleDateString("en-US", {
        year: "numeric",
        month: "long",
        day: "numeric",
        timeZone: "UTC",
      }),
    ).toBe(V3_SUNSET_HUMAN);
  });

  // Every family that already stamps `_deprecation` shares V3_NOTICE, so a new
  // family that forgets it would ship without the live-read delay warning.
  it("puts the live-read delay notice on every legacy `_deprecation.message`", () => {
    const families = [
      OBSERVATIONS_V1_DEPRECATION,
      TRACES_DEPRECATION,
      SESSIONS_DEPRECATION,
      SCORES_DEPRECATION,
      METRICS_DEPRECATION,
      DATASET_RUN_ITEMS_DEPRECATION,
      DATASET_RUNS_DEPRECATION,
      INGESTION_DEPRECATION,
    ];

    for (const family of families) {
      expect(family.message).toContain(V3_DELAY_NOTICE);
    }
  });

  // GET /traces has no drop-in list. Agents that still call it only see this
  // notice, so it has to name the per-trace cost recipe and link that section.
  it("points the traces deprecation at the per-trace migration recipe", () => {
    expect(TRACES_DEPRECATION.docsUrl).toBe(
      "https://langfuse.com/faq/all/deprecated-api-migration#traces",
    );
    expect(TRACES_DEPRECATION.message).toContain(
      "Group v2 observation rows by traceId; sum totalCost per trace (recipe in the guide).",
    );
    // totalCost is in the usage group. The default response is only core and basic.
    expect(TRACES_DEPRECATION.replacement).toBe(
      "GET /api/public/v2/observations?fields=core,basic,usage&fromStartTime=<from>&toStartTime=<to>",
    );
    expect(TRACES_DEPRECATION.message).toContain("fields=core,basic,usage");
  });

  it("leads with the ingestion sunset and names the write successors", () => {
    const message = INGESTION_DEPRECATION.message;
    expect(message).toContain(`shut down on ${V3_SUNSET_HUMAN}`);
    expect(message).toContain("except for score events");
    expect(message).toContain("rejects all other event types");
    expect(message).toContain("POST /api/public/scores");
    expect(message).toContain(
      "prefer upgrading to the current Python and JS SDKs",
    );
    expect(message).toContain("custom auto-instrumentation");
    expect(message).toContain("curl");
    expect(message).toContain("POST /api/public/otel/v1/traces");
    expect(message).toContain(
      "The only path to live data is OpenTelemetry ingestion",
    );
    expect(message).toContain(
      "other public APIs may have data delays of several minutes",
    );

    // Read guidance points at the live v2 surfaces and their docs.
    expect(INGESTION_DEPRECATION.message).toContain(
      "GET /api/public/v2/observations",
    );
    expect(INGESTION_DEPRECATION.message).toContain(
      "GET /api/public/v2/metrics",
    );
    expect(INGESTION_DEPRECATION.message).toContain(
      "https://langfuse.com/docs/api-and-data-platform/features/public-api#v3",
    );
    expect(INGESTION_DEPRECATION.message).toContain(
      "https://langfuse.com/docs/api-and-data-platform/features/public-api#v2",
    );
  });

  it("supports deprecated endpoints at a service base path", () => {
    withDefinition(
      {
        "api.yml": "base-path: /api\n",
        "service.yml": [
          "service:",
          "  base-path: /public",
          "  endpoints:",
          "    get:",
          "      availability:",
          "        status: deprecated",
          `        message: "${MESSAGE}"`,
          "      method: GET",
          '      path: ""',
          "",
        ].join("\n"),
      },
      (directory) => {
        expect(getFernDeprecatedOperations(directory)).toEqual([
          { method: "get", endpointPath: "/api/public", message: MESSAGE },
        ]);
      },
    );
  });

  it("refuses a deprecation without a message", () => {
    withDefinition(
      {
        "api.yml": "base-path: /api\n",
        "service.yml": [
          "service:",
          "  endpoints:",
          "    get:",
          "      availability: deprecated",
          "      method: GET",
          "      path: /traces",
          "",
        ].join("\n"),
      },
      (directory) => {
        expect(() => getFernDeprecatedOperations(directory)).toThrow(
          /must define availability.message/,
        );
      },
    );
  });

  it("stamps the flag and the notice, leaving other operations untouched", () => {
    const stamped = stampDeprecations(
      SPEC,
      operations([["get", "/api/public/traces", MESSAGE]]),
    );
    const openApi = parseSpec(stamped);
    const operation = openApi.paths["/api/public/traces"].get;

    expect(operation.deprecated).toBe(true);
    expect(operation.description).toBe(
      `${deprecationNotice(MESSAGE)}\n\nGet list of traces`,
    );

    const untouched = openApi.paths["/api/public/traces"].post;
    expect(untouched.description).toBe("Create a trace");
    expect(untouched.deprecated).toBeUndefined();
    expect(stamped).toContain("      description: Create a trace\n");
  });

  it("keeps the aliased security block intact", () => {
    const stamped = stampDeprecations(
      SPEC,
      operations([["get", "/api/public/traces", MESSAGE]]),
    );

    expect(stamped.match(/security: \*ref_0/g)).toHaveLength(2);
    expect(
      parseSpec(stamped).paths["/api/public/traces"].post.security,
    ).toEqual([{ BasicAuth: [] }]);
  });

  it("preserves the block style and text of a multi-line description", () => {
    const stamped = stampDeprecations(
      SPEC,
      operations([["get", "/api/public/sessions", MESSAGE]]),
    );

    expect(stamped).toContain("      description: >-\n");
    expect(stamped).toContain(
      "        Sessions group traces that belong to one conversation.\n",
    );
    expect(
      parseSpec(stamped).paths["/api/public/sessions"].get.description,
    ).toBe(
      `${deprecationNotice(MESSAGE)}\n\nGet sessions.\n\nSessions group traces that belong to one conversation.`,
    );
  });

  it("keeps a literal description literal instead of folding it", () => {
    const literal = SPEC.replace("description: >-", "description: |-");
    const stamped = stampDeprecations(
      literal,
      operations([["get", "/api/public/sessions", MESSAGE]]),
    );

    expect(stamped).toContain("      description: |-\n");
    expect(
      parseSpec(stamped).paths["/api/public/sessions"].get.description,
    ).toContain(deprecationNotice(MESSAGE));
  });

  it("is idempotent across repeated runs", () => {
    const deprecated = operations([
      ["get", "/api/public/traces", MESSAGE],
      ["get", "/api/public/sessions", MESSAGE],
    ]);
    const once = stampDeprecations(SPEC, deprecated);

    expect(stampDeprecations(once, deprecated)).toBe(once);
  });

  it("replaces an outdated notice instead of stacking a second one", () => {
    const once = stampDeprecations(
      SPEC,
      operations([["get", "/api/public/traces", "Old guidance."]]),
    );
    const twice = stampDeprecations(
      once,
      operations([["get", "/api/public/traces", "New guidance."]]),
    );

    expect(parseSpec(twice).paths["/api/public/traces"].get.description).toBe(
      `${deprecationNotice("New guidance.")}\n\nGet list of traces`,
    );
  });

  it("refuses a description that already opens with a hand-written notice", () => {
    const handWritten = SPEC.replace(
      "description: Get list of traces",
      "description: '**Deprecated.** Use something else.'",
    );

    expect(() =>
      stampDeprecations(
        handWritten,
        operations([["get", "/api/public/traces", MESSAGE]]),
      ),
    ).toThrow(/hand-written deprecation notice/);
  });

  it("fails when a deprecated endpoint has no operation in the spec", () => {
    expect(() =>
      stampDeprecations(
        SPEC,
        operations([["get", "/api/public/does-not-exist", MESSAGE]]),
      ),
    ).toThrow(/does not contain GET \/api\/public\/does-not-exist/);
  });
});
