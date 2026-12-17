import { useReducer, useState } from "react";
import { expect, fn, spyOn, waitFor } from "storybook/test";

import preview from "@/.storybook/preview";
import { tracingSetupPrompt } from "@/src/features/open-in-agent/constants/promptTemplates";
import { onboardingApiKeyHint } from "@/src/features/apiKey/fns/onboardingApiKey";

import { INITIAL_TRACING_SETUP } from "./constants/initialTracingSetup";
import { tracingSetupReducer } from "./fns/tracingSetupReducer";
import Page from "@/src/components/layouts/Page";
import { TracingSetup } from "./TracingSetup";
import type {
  ProjectKeys,
  TracingSetupProps,
  TracingSetupState,
} from "./types";

const keyHint = (roleSelectionEnabled: boolean) => ({
  ...onboardingApiKeyHint(roleSelectionEnabled),
  roleName: roleSelectionEnabled ? "Developer" : "Full access",
});
const actions = {
  onPickPath: fn(),
  onBackToChoice: fn(),
  onPickAgent: fn(),
  onCopyPrompt: fn(),
  onOpenIn: fn(),
  onAfterCopyInstall: fn(),
  onAfterCopyKeys: fn(),
  onCreateKeys: fn(),
  onRetryKeys: fn(),
  onAfterManualLinkClick: fn(),
};

const PROJECT_ID = "cm1c3c3684project";

const base = {
  isLoading: false as const,
  projectId: PROJECT_ID,
  keys: { status: "none" } as ProjectKeys,
  baseUrl: "https://cloud.langfuse.com",
  keyHint: keyHint(true),
  manageKeysHref: "/project/demo/settings/api-keys",
  prompt: tracingSetupPrompt.build({}),
  rememberedTool: null,
  actions,
};

const setup = (
  overrides: Partial<Extract<TracingSetupState, { step: "setup" }>>,
): TracingSetupState => ({
  step: "setup",
  path: "app",
  agent: "claudeCode",
  done: { prompt: false, install: false, env: false },
  via: { copied: false, openedInTool: false },
  ...overrides,
});

const READY: ProjectKeys = {
  status: "ready",
  keys: {
    publicKey: PROJECT_ID,
    secretKey: "sk-lf-e53b07a1-4c2b-6a09",
  },
};

/** Every story but Loading renders the ready setup. */
const ready = (args: TracingSetupProps) => {
  if (args.isLoading) throw new Error("This story renders the ready setup.");
  return args;
};

const meta = preview.meta({ component: TracingSetup });

export const Playground = meta.story({
  name: "Playground: click through every state",
  args: { ...base, state: INITIAL_TRACING_SETUP },
  argTypes: {
    keys: {
      name: "Project keys at start",
      options: ["none", "existing", "noAccess"],
      mapping: {
        none: { status: "none" },
        existing: { status: "existing" },
        noAccess: { status: "noAccess" },
      },
      control: { type: "radio" },
    },
    keyHint: {
      name: "Key roles",
      options: ["on (Developer key)", "off (Full access key)"],
      mapping: {
        "on (Developer key)": keyHint(true),
        "off (Full access key)": keyHint(false),
      },
      control: { type: "radio" },
    },
    rememberedTool: {
      name: "Tool remembered from last time",
      options: ["none", "cursor", "claudeCode", "codex"],
      mapping: { none: null },
      control: { type: "radio" },
    },
    baseUrl: { name: "This instance's address", control: { type: "text" } },
    state: { table: { disable: true } },
    prompt: { table: { disable: true } },
    manageKeysHref: { table: { disable: true } },
    actions: { table: { disable: true } },
  },
  render: function Render(storyArgs) {
    const args = ready(storyArgs);
    const [state, dispatch] = useReducer(
      tracingSetupReducer,
      INITIAL_TRACING_SETUP,
    );
    const [createdKeys, setCreatedKeys] = useState<ProjectKeys | null>(null);
    const [rememberedTool, setRememberedTool] = useState(args.rememberedTool);
    const keys = createdKeys ?? args.keys;
    const createKeys = () => {
      if (keys.status !== "none" && keys.status !== "existing") return;
      setCreatedKeys({ status: "creating" });
      setTimeout(() => setCreatedKeys(READY), 900);
    };
    return (
      <TracingSetup
        {...args}
        state={state}
        keys={keys}
        rememberedTool={rememberedTool}
        actions={{
          ...args.actions,
          onPickPath: (path) => {
            dispatch({ type: "pickPath", path });
            if (keys.status === "none") createKeys();
          },
          onBackToChoice: () => dispatch({ type: "backToChoice" }),
          onPickAgent: (agent) => dispatch({ type: "pickAgent", agent }),
          onCopyPrompt: () => {
            dispatch({ type: "copyPrompt" });
            args.actions.onCopyPrompt();
          },
          onOpenIn: (tool, href) => {
            dispatch({ type: "openInTool" });
            setRememberedTool(tool);
            args.actions.onOpenIn(tool, href);
          },
          onAfterCopyInstall: () => dispatch({ type: "copyInstall" }),
          onAfterCopyKeys: () => dispatch({ type: "copyEnv" }),
          onCreateKeys: createKeys,
        }}
      />
    );
  },
});

export const Loading = meta.story({
  args: { isLoading: true },
});

export const Choice = meta.story({
  args: { ...base, state: INITIAL_TRACING_SETUP },
});

export const AppWithAgent = meta.story({
  args: { ...base, state: setup({}), keys: { status: "creating" } },
});

export const AppWithAgentKeysReady = meta.story({
  args: {
    ...base,
    state: setup({
      done: { prompt: true, install: false, env: false },
      via: { copied: true, openedInTool: false },
    }),
    keys: READY,
  },
});

export const OpenedInRememberedTool = meta.story({
  args: {
    ...base,
    state: setup({
      done: { prompt: true, install: false, env: false },
      via: { copied: false, openedInTool: true },
    }),
    keys: READY,
    rememberedTool: "cursor",
  },
});

export const BackOnAppAfterASwitch = meta.story({
  name: "(Test) A switch of path shows the prompt as not copied",
  args: {
    ...base,
    state: setup({
      done: { prompt: false, install: false, env: false },
      via: { copied: true, openedInTool: true },
    }),
    keys: READY,
  },
  play: async ({ canvas, canvasElement }) => {
    // The prompt went out before a switch of path, which clears its tick: the step reads as not done again.
    await expect(
      canvas.getByRole("button", { name: "Copy prompt" }),
    ).toBeVisible();
    await expect(canvasElement).not.toHaveTextContent("Nothing happened?");
  },
});

export const CodingAgentClaudeCode = meta.story({
  args: { ...base, state: setup({ path: "codingAgent" }), keys: READY },
});

export const CodingAgentCodex = meta.story({
  name: "(Test) Each coding agent ends on its own last step",
  args: {
    ...base,
    state: setup({ path: "codingAgent", agent: "codex" }),
    keys: READY,
  },
  play: async ({ canvas }) => {
    await expect(
      canvas.getByRole("heading", {
        name: "Restart Codex: sessions will appear here",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        "Trust the Langfuse hook when Codex asks. Your next session shows up within seconds.",
      ),
    ).toBeVisible();
    await expect(
      canvas.getByText("Waiting for your first trace"),
    ).toBeVisible();
  },
});

export const KeysExisting = meta.story({
  args: { ...base, state: setup({}), keys: { status: "existing" } },
});

export const KeysNoAccess = meta.story({
  name: "(Test) A member's .env shows the project id as the public key",
  args: { ...base, state: setup({}), keys: { status: "noAccess" } },
  play: async ({ canvas }) => {
    await expect(canvas.getByTitle(PROJECT_ID)).toBeInTheDocument();
    await expect(canvas.queryByText("<your-project-id>")).toBeNull();
  },
});

export const KeysReadFailed = meta.story({
  name: "(Test) A failed key read offers Try again",
  args: { ...base, state: setup({}), keys: { status: "error" } },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(actions.onRetryKeys).toHaveBeenCalled();
  },
});

export const ClaudeCodeWithSavedKey = meta.story({
  name: "(Test) Claude Code installs with a saved key when none is made here",
  args: {
    ...base,
    state: setup({ path: "codingAgent", agent: "claudeCode" }),
    keys: { status: "existing" },
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(
      canvas.getByRole("heading", {
        name: "Pick your agent and install its plugin",
      }),
    ).toBeVisible();
    await expect(canvasElement).toHaveTextContent(
      `--config LANGFUSE_PUBLIC_KEY=${PROJECT_ID}`,
    );
    await expect(canvasElement).toHaveTextContent(
      "--config LANGFUSE_SECRET_KEY=sk-lf-YOUR_SECRET_KEY",
    );
    // A shell reads < and > as redirection, so the placeholder holds neither.
    await expect(canvasElement).not.toHaveTextContent("<your-secret-key>");
    // Step 1 offers the copy; step 2's block stays under its veil.
    await expect(
      canvas.getByRole("button", { name: "Copy command" }),
    ).toBeVisible();
  },
});

export const KeyReadyExplainsTheKey = meta.story({
  name: "(Test) A ready key says what it can do",
  args: { ...base, state: setup({}), keys: READY },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("What the key can do")).toBeVisible();
  },
});

export const KeyRolesOff = meta.story({
  args: {
    ...base,
    state: setup({}),
    keys: READY,
    keyHint: keyHint(false),
  },
});

export const InTracesPage = meta.story({
  name: "In the Tracing page",
  args: { ...base, state: INITIAL_TRACING_SETUP },
  render: (args) => (
    <Page headerProps={{ title: "Tracing" }} scrollable>
      <TracingSetup {...args} />
    </Page>
  ),
});

export const TestWalkthrough = meta.story({
  name: "(Test) From the choice to the keys",
  args: { ...base, state: INITIAL_TRACING_SETUP },
  render: function Render(storyArgs) {
    const args = ready(storyArgs);
    const [state, dispatch] = useReducer(
      tracingSetupReducer,
      INITIAL_TRACING_SETUP,
    );
    const [keys, setKeys] = useState<ProjectKeys>({ status: "none" });
    return (
      <TracingSetup
        {...args}
        state={state}
        keys={keys}
        actions={{
          ...args.actions,
          onPickPath: (path) => {
            dispatch({ type: "pickPath", path });
            setKeys(READY);
          },
          onBackToChoice: () => dispatch({ type: "backToChoice" }),
          onPickAgent: (agent) => dispatch({ type: "pickAgent", agent }),
          onCopyPrompt: () => dispatch({ type: "copyPrompt" }),
          onOpenIn: (tool, href) => {
            dispatch({ type: "openInTool" });
            args.actions.onOpenIn(tool, href);
          },
        }}
      />
    );
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Set up tracing" }),
    );
    await expect(
      canvas.getByRole("heading", {
        name: "Set up tracing with your coding agent",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("heading", { name: "Add your keys to .env" }),
    ).toBeVisible();
    await expect(
      canvas.getByText(
        "Copy these keys before leaving this page. The secret is shown only once.",
      ),
    ).toBeVisible();
    // The picked card is gone, so focus moves to the setup's title, not the top of the page.
    await waitFor(() =>
      expect(canvasElement.querySelector("#tracing-setup-title")).toHaveFocus(),
    );
    // The strip shows "Waiting…"; a screen reader hears what it waits for.
    await expect(canvas.getByRole("status")).toHaveTextContent(
      "Waiting… for first trace",
    );

    await expect(
      canvas.getByRole("link", { name: /100\+ integrations/ }),
    ).toHaveAttribute("href", "https://langfuse.com/integrations");

    await userEvent.click(canvas.getByRole("button", { name: "Copy prompt" }));
    await expect(canvas.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(canvas.queryByLabelText("Completed")).toBeNull();

    // "Pick target" goes back to the cards; the same card resumes where the setup was.
    await userEvent.click(canvas.getByRole("button", { name: /Pick target/ }));
    await expect(
      canvas.getByRole("heading", {
        name: "Let's trace what your agents are doing",
      }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Set up tracing" }),
    );
    await expect(canvas.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: /100\+ integrations/ }),
    ).toBeVisible();

    // Step 3 says what happens next.
    await expect(
      canvas.getByRole("heading", {
        name: "Run your app, traces will appear here",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByText("Waiting for your first trace"),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: /Pick target/ }));
    await userEvent.click(
      canvas.getByRole("button", { name: "Set up your agent" }),
    );
    await expect(
      canvas.getByRole("heading", { name: "Install and connect Claude Code" }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("heading", {
        name: "Restart Claude Code: sessions will appear here",
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: /More agents/ }),
    ).toHaveAttribute(
      "href",
      "https://langfuse.com/integrations#developer-tools",
    );
    await expect(canvasElement).toHaveTextContent(
      "--config LANGFUSE_PUBLIC_KEY=cm1c3c3684project",
    );

    const codex = canvas.getByRole("button", { name: "Codex" });
    await userEvent.click(codex);
    await expect(codex).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(canvas.getByText("~/.codex/langfuse.json")).toBeVisible(),
    );
    await expect(actions.onOpenIn).not.toHaveBeenCalled();
  },
});

export const TestSecretStaysMasked = meta.story({
  name: "(Test) The secret key is masked until shown",
  args: { ...base, state: setup({}), keys: READY },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await expect(canvasElement).not.toHaveTextContent(
      "sk-lf-e53b07a1-4c2b-6a09",
    );
    const writeText = spyOn(
      navigator.clipboard,
      "writeText",
    ).mockResolvedValue();
    try {
      await userEvent.click(
        canvas.getByRole("button", { name: "Copy LANGFUSE_SECRET_KEY" }),
      );
      await expect(writeText).toHaveBeenLastCalledWith(
        "sk-lf-e53b07a1-4c2b-6a09",
      );
      await userEvent.click(
        canvas.getByRole("button", { name: "Copy LANGFUSE_PUBLIC_KEY" }),
      );
      await expect(writeText).toHaveBeenLastCalledWith(PROJECT_ID);
      await userEvent.click(
        canvas.getByRole("button", { name: "Copy LANGFUSE_BASE_URL" }),
      );
      await expect(writeText).toHaveBeenLastCalledWith(
        "https://cloud.langfuse.com",
      );
      await userEvent.click(canvas.getByRole("button", { name: "Copy .env" }));
      await expect(writeText).toHaveBeenLastCalledWith(
        [
          'LANGFUSE_SECRET_KEY="sk-lf-e53b07a1-4c2b-6a09"',
          `LANGFUSE_PUBLIC_KEY="${PROJECT_ID}"`,
          'LANGFUSE_BASE_URL="https://cloud.langfuse.com"',
        ].join("\n"),
      );
    } finally {
      writeText.mockRestore();
    }
    await userEvent.click(canvas.getByRole("button", { name: "Show secret" }));
    await expect(canvasElement).toHaveTextContent("sk-lf-e53b07a1-4c2b-6a09");
  },
});

export const TestOpenInRemembered = meta.story({
  name: "(Test) The remembered tool opens in one click",
  args: { ...base, state: setup({}), keys: READY, rememberedTool: "cursor" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Open in Cursor" }),
    );
    await expect(actions.onOpenIn).toHaveBeenCalledWith(
      "cursor",
      expect.stringMatching(
        /^cursor:\/\/anysphere\.cursor-deeplink\/prompt\?text=Install%2520the%2520Langfuse/,
      ),
    );
  },
});

/** The blocks a viewer would see jump if the loading state and the choice disagreed. */
const CHOICE_BLOCKS = [
  "header h2",
  "header div > p",
  "header ol",
  "section > div.grid",
  "article:nth-of-type(1)",
  "div.grid > article:last-child",
];

const offsetIn = (section: Element, selector: string) => {
  const box = section.querySelector(selector)?.getBoundingClientRect();
  const origin = section.getBoundingClientRect();
  if (!box) throw new Error(`no ${selector}`);
  return {
    x: box.x - origin.x,
    y: box.y - origin.y,
    width: box.width,
    height: box.height,
  };
};

export const TestLoadingLinesUpWithTheChoice = meta.story({
  name: "(Test) Loading lines up with the choice, block by block",
  args: { ...base, state: INITIAL_TRACING_SETUP },
  render: (args) => (
    <div className="grid">
      <div className="col-start-1 row-start-1" data-loading>
        <TracingSetup isLoading />
      </div>
      <div className="invisible col-start-1 row-start-1" data-choice>
        <TracingSetup {...args} />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const loading = canvasElement.querySelector("[data-loading] section");
    const choice = canvasElement.querySelector("[data-choice] section");
    if (!loading || !choice) throw new Error("both sections render");
    for (const block of CHOICE_BLOCKS) {
      const want = offsetIn(choice, block);
      const got = offsetIn(loading, block);
      for (const side of ["x", "y", "width", "height"] as const) {
        await expect(
          Math.abs(got[side] - want[side]),
          `${block} ${side}`,
        ).toBeLessThan(1);
      }
    }
  },
});
