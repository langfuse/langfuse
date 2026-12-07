import preview from "@/.storybook/preview";
import { GatewayRequestNewLink } from "./GatewayRequestNewLink";

const meta = preview.meta({
  component: GatewayRequestNewLink,
});

export const Provider = meta.story({
  args: { kind: "provider" },
});

export const Guardrail = meta.story({
  args: { kind: "guardrail" },
});

export const Inline = meta.story({
  args: {
    kind: "guardrail",
    label: "request a new one",
    variant: "inline",
  },
});
