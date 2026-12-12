import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import {
  prepareExternalRelay,
  prepareHostedApp,
} from "@/src/features/apps/server/package";
import { APP_EXAMPLE_HTML } from "@/src/features/apps/authoring";

const scriptPolicy = (script: string) =>
  `'sha256-${createHash("sha256").update(script).digest("base64")}'`;

function scripts(html: string): string[] {
  const found: string[] = [];
  const visit = (node: DefaultTreeAdapterMap["node"]) => {
    if ("tagName" in node && node.tagName === "script")
      found.push(
        node.childNodes
          .map((child) => ("value" in child ? child.value : ""))
          .join(""),
      );
    if ("childNodes" in node) node.childNodes.forEach(visit);
  };
  visit(parse(html));
  return found;
}

describe("hosted app package boundary", () => {
  it("repackages inert markup with one hash-pinned bootstrap before the entry", () => {
    const html = prepareHostedApp(
      '<!doctype html><html><head><style>body{color:red}</style></head><body><p id="status">Ready</p><script>document.getElementById("status").textContent="Loaded";</script></body></html>',
    );
    const outer = scripts(html);
    expect(outer).toHaveLength(1);
    expect(html).toContain(`script-src ${scriptPolicy(outer[0])}`);
    // The guest is JSON-encoded, never interpolated into the relay document as executable markup.
    const encoded = outer[0].match(
      /source=(\{"mode":"hosted","value":.*?\});\nconst child/,
    );
    expect(encoded).not.toBeNull();
    const inner = (JSON.parse(encoded![1]) as { value: string }).value;
    const guest = scripts(inner);
    expect(guest).toHaveLength(1);
    expect(inner).toContain(`script-src ${scriptPolicy(guest[0])}`);
    expect(html).toContain(
      `script-src ${scriptPolicy(outer[0])} ${scriptPolicy(guest[0])}`,
    );
    expect(inner).not.toContain("script-src 'unsafe-inline'");
    expect(
      guest[0].indexOf("Object.defineProperty(globalThis,name"),
    ).toBeLessThan(guest[0].indexOf('document.getElementById("status")'));
    expect(inner).toContain("connect-src 'none'");
    expect(outer[0]).toContain("event.source===child.contentWindow");
    expect(outer[0]).toContain("event.source===parent");
  });

  it("accepts the authoring example through the same parser and controlled loader", () => {
    expect(scripts(prepareHostedApp(APP_EXAMPLE_HTML))).toHaveLength(1);
  });

  it.each([
    '<img src="https://example.com/image.png"><script>0</script>',
    '<button onclick="alert(1)">x</button><script>0</script>',
    '<iframe srcdoc="x"></iframe><script>0</script>',
    '<script src="https://example.com/app.js"></script>',
    "<script>0</script><script>1</script>",
    "<svg><script>0</script></svg>",
    '<meta http-equiv="refresh" content="0;url=https://example.com"><script>0</script>',
    '<script>import("https://example.com/a.js")</script>',
    '<script>eval("0")</script>',
    '<script>new Worker("x")</script>',
    '<script type="module">0</script>',
  ])("rejects unsupported executable or remote bundle paths: %s", (source) => {
    expect(() => prepareHostedApp(source)).toThrow("Unsupported app bundle");
  });

  it("pins external relay delivery and navigation to the configured origin", () => {
    const { html, csp } = prepareExternalRelay(
      "https://example.com/app?mode=demo",
    );
    const [script] = scripts(html);
    expect(csp).toContain("frame-src https://example.com;");
    expect(csp).toContain(`script-src ${scriptPolicy(script)}`);
    expect(script).toContain("event.origin===guestOrigin");
    expect(script).toContain("revoked=true;channel=null");
    expect(script).toContain('"allow-scripts allow-same-origin allow-forms"');
  });
});
