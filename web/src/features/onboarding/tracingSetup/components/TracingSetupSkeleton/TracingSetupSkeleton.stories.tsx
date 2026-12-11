import { expect, fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { onboardingApiKeyHint } from "@/src/features/apiKey/fns/onboardingApiKey";
import { tracingSetupPrompt } from "@/src/features/open-in-agent/constants/promptTemplates";
import { INITIAL_TRACING_SETUP } from "../../constants/initialTracingSetup";
import { TracingSetup } from "../../TracingSetup";
import { TracingSetupSkeleton } from "./TracingSetupSkeleton";

const meta = preview.meta({ component: TracingSetupSkeleton });

export const Default = meta.story({});

const noop = fn();

/** The blocks a viewer would see jump if the skeleton and the setup disagreed, each found in both. */
const BLOCKS: { name: string; real: string; skeleton: string }[] = [
  { name: "title", real: "header h2", skeleton: "header p:nth-of-type(1)" },
  {
    name: "subline",
    real: "header div > p",
    skeleton: "header p:nth-of-type(2)",
  },
  { name: "steps", real: "header ol", skeleton: "header ol" },
  { name: "cards", real: "section > div.grid", skeleton: "section > div.grid" },
  {
    name: "first card",
    real: "article:nth-of-type(1)",
    skeleton: "div.grid > div:nth-child(1)",
  },
  {
    name: "second card",
    real: "div.grid > article:last-child",
    skeleton: "div.grid > div:nth-child(3)",
  },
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

export const LinesUpWithTheSetup = meta.story({
  name: "(Test) Lines up with the setup, block by block",
  render: () => (
    <div className="grid">
      <div className="col-start-1 row-start-1">
        <TracingSetupSkeleton />
      </div>
      <div className="invisible col-start-1 row-start-1" data-real>
        <TracingSetup
          state={INITIAL_TRACING_SETUP}
          projectId="cm1c3c3684project"
          keys={{ status: "none" }}
          baseUrl="https://cloud.langfuse.com"
          keyHint={{ ...onboardingApiKeyHint(true), roleName: "Developer" }}
          manageKeysHref="/project/demo/settings/api-keys"
          prompt={tracingSetupPrompt.build({})}
          rememberedTool={null}
          actions={{
            onPickPath: noop,
            onBackToChoice: noop,
            onPickAgent: noop,
            onCopyPrompt: noop,
            onOpenIn: noop,
            onAfterCopyInstall: noop,
            onAfterCopyKeys: noop,
            onCreateKeys: noop,
            onRetryKeys: noop,
            onAfterManualLinkClick: noop,
          }}
        />
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const skeleton = canvasElement.querySelector("section[aria-busy]");
    const real = canvasElement.querySelector("[data-real] section");
    if (!skeleton || !real) throw new Error("both sections render");
    for (const block of BLOCKS) {
      const want = offsetIn(real, block.real);
      const got = offsetIn(skeleton, block.skeleton);
      for (const side of ["x", "y", "width", "height"] as const) {
        await expect(
          Math.abs(got[side] - want[side]),
          `${block.name} ${side}`,
        ).toBeLessThan(1);
      }
    }
  },
});
