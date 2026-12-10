import { useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Textarea } from "@/src/components/design-system/fields/Textarea/Textarea";
import { APP_HTML_MAX_BYTES, type AppSource } from "../contracts";
import { APP_AUTHORING_PROMPT, APP_EXAMPLE_HTML } from "../authoring";

export function AppSourceEditor({
  value,
  onChange,
}: {
  value: AppSource;
  onChange: (source: AppSource) => void;
}) {
  const [notice, setNotice] = useState("");

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > APP_HTML_MAX_BYTES) {
      setNotice("Choose an HTML file smaller than 1 MB.");
      return;
    }
    try {
      onChange({ mode: "hosted", html: await file.text() });
      setNotice("HTML loaded. Save it to create a version.");
    } catch {
      setNotice("The file could not be read. Try another HTML file.");
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(APP_AUTHORING_PROMPT);
      setNotice("Agent prompt copied.");
    } catch {
      setNotice("Copy the agent prompt from the instructions below.");
    }
  }

  return (
    <div data-sentry-block className="ph-no-capture flex flex-col gap-3">
      <label className="flex flex-col gap-1 text-sm">
        Hosting
        <SelectInput
          value={value.mode}
          options={[
            { value: "hosted", label: "Langfuse-hosted HTML" },
            { value: "external", label: "External HTTPS app" },
          ]}
          onValueChange={(mode) => {
            onChange(
              mode === "hosted" ? { mode, html: "" } : { mode, url: "" },
            );
            setNotice("");
          }}
          placeholder="Choose hosting"
        />
      </label>
      {value.mode === "hosted" ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            Prebuilt HTML
            <Textarea
              aria-label="Prebuilt HTML"
              value={value.html}
              onChange={(event) =>
                onChange({ mode: "hosted", html: event.target.value })
              }
              placeholder="Paste one self-contained HTML document"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Or upload an HTML file (up to 1 MB)
            <input
              type="file"
              accept=".html,.htm,text/html"
              onChange={(event) => upload(event.target.files?.[0])}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              text="Use working example"
              variant="outline"
              onClick={() => {
                onChange({ mode: "hosted", html: APP_EXAMPLE_HTML });
                setNotice("Example loaded. Save it to create a version.");
              }}
            />
            <Button
              text="Copy agent prompt"
              variant="outline"
              onClick={copyPrompt}
            />
          </div>
          <details className="rounded-md border p-3 text-sm">
            <summary className="cursor-pointer font-bold">
              Authoring contract
            </summary>
            <pre className="mt-3 font-sans text-xs whitespace-pre-wrap">
              {APP_AUTHORING_PROMPT}
            </pre>
          </details>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm">
            App URL
            <Input
              type="url"
              value={value.url}
              onChange={(event) =>
                onChange({ mode: "external", url: event.target.value })
              }
              placeholder="https://apps.example.com/my-app"
              required
            />
          </label>
          <p className="text-muted-foreground rounded-md border p-3 text-sm">
            This destination receives the current project ID, viewer ID and
            name, app and placement IDs, the configured queue/dashboard/tool
            target, and the selected resource identifiers. Standalone apps also
            receive app_* query parameters. Data is sent directly from the
            viewer’s browser and may leave the Langfuse region. External apps
            can use their own backend and cannot read Langfuse through
            project.get. Only configure a destination approved for these fields.
          </p>
        </>
      )}
      {notice ? (
        <p role="status" className="text-muted-foreground text-sm">
          {notice}
        </p>
      ) : null}
    </div>
  );
}
