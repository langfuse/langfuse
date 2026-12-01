import preview from "@/.storybook/preview";
import { ProviderReportedPriceTag } from "./ProviderReportedPriceTag";

const meta = preview.meta({ component: ProviderReportedPriceTag });

export const OpenRouter = meta.story({
  args: { provider: "OPENROUTER" as const },
});

export const Vercel = meta.story({
  args: { provider: "VERCEL" as const },
});

export const Xai = meta.story({
  args: { provider: "XAI" as const },
});
