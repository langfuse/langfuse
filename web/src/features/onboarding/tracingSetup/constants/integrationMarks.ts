import {
  SiAnthropic,
  SiLangchain,
  SiOpenai,
  SiOpentelemetry,
  SiVercel,
} from "@langfuse/icons/si";

import type { BrandMark } from "../types";

/** A few integrations, standing for all of them. */
export const INTEGRATION_LOGOS: { name: string; mark: BrandMark }[] = [
  { name: "OpenAI", mark: { kind: "icon", icon: SiOpenai } },
  { name: "Anthropic", mark: { kind: "icon", icon: SiAnthropic } },
  { name: "LangChain", mark: { kind: "icon", icon: SiLangchain } },
  { name: "Vercel AI SDK", mark: { kind: "icon", icon: SiVercel } },
  { name: "OpenTelemetry", mark: { kind: "icon", icon: SiOpentelemetry } },
];
