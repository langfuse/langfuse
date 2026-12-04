import { buildMcpAppCsp } from "./frameDocument";

describe("buildMcpAppCsp", () => {
  it("allows nothing beyond inline code when the resource declares no CSP", () => {
    const csp = buildMcpAppCsp(undefined);
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("base-uri 'none'");
  });

  it("maps the declared domains to their directives", () => {
    const csp = buildMcpAppCsp({
      resourceDomains: ["https://cloud.langfuse.com"],
      connectDomains: ["https://api.example.com", "wss://*.example.com"],
    });
    expect(csp).toContain(
      "script-src 'unsafe-inline' 'unsafe-eval' blob: https://cloud.langfuse.com",
    );
    expect(csp).toContain(
      "connect-src https://api.example.com wss://*.example.com",
    );
  });

  it("drops entries that are not plain origins", () => {
    const csp = buildMcpAppCsp({
      resourceDomains: [
        "'unsafe-hashes'",
        "https://ok.example.com; script-src *",
      ],
      connectDomains: ["*"],
    });
    expect(csp).not.toContain("unsafe-hashes");
    expect(csp).not.toContain("script-src *");
    expect(csp).toContain("connect-src 'none'");
  });
});
