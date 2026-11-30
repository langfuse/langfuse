import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";

type Schema = { $ref?: string; properties?: Record<string, unknown> };
type Operation = {
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>;
};
type OpenApiDocument = {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
};

const openApiPath = path.resolve(
  process.cwd(),
  "public/generated/api/openapi.yml",
);

describe("OpenAPI error responses", () => {
  it("declares body properties for every JSON client error response", () => {
    const spec = parse(fs.readFileSync(openApiPath, "utf8"), {
      maxAliasCount: -1,
    }) as OpenApiDocument;

    const undeclared = Object.entries(spec.paths).flatMap(
      ([endpointPath, operations]) =>
        Object.entries(operations).flatMap(([method, operation]) =>
          Object.entries(operation.responses)
            .filter(([status]) => status.startsWith("4"))
            .filter(([, response]) => {
              const json = response.content?.["application/json"];
              if (!json) return false;
              const name = json.schema?.$ref?.split("/").pop();
              const schema = name ? spec.components.schemas[name] : json.schema;
              return !schema?.properties;
            })
            .map(([status]) => `${method} ${endpointPath} ${status}`),
        ),
    );

    expect(undeclared).toEqual([]);
  });
});
