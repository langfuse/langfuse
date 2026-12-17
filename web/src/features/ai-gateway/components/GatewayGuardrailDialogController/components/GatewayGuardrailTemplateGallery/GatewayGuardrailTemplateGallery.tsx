import { Split, type IconComponent } from "@langfuse/icons";
import { AwsColorMark, LakeraMark } from "@langfuse/icons/brand";
import { SiOpenai } from "@langfuse/icons/si";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { GatewayDialogDescription } from "@/src/features/ai-gateway/components/GatewayDialogDescription/GatewayDialogDescription";
import {
  GatewayTemplateCard,
  type GatewayTemplateCardPreview,
} from "@/src/features/ai-gateway/components/GatewayTemplateCard/GatewayTemplateCard";
import {
  GATEWAY_GUARDRAIL_TEMPLATES,
  type GatewayGuardrailTemplate,
  type GatewayGuardrailTemplatePreview,
} from "@/src/features/ai-gateway/constants/gatewayGuardrailTemplates";
import { buildGatewayFeatureRequestUrl } from "@/src/features/ai-gateway/fns/buildGatewayFeatureRequestUrl";

const REQUEST_GUARDRAIL_URL = buildGatewayFeatureRequestUrl("guardrail");

const BUILT_IN_TEMPLATES = GATEWAY_GUARDRAIL_TEMPLATES.filter(
  (template) => !template.external,
);
const INTEGRATION_TEMPLATES = GATEWAY_GUARDRAIL_TEMPLATES.filter((template) =>
  Boolean(template.external),
);
const SIZING_TEMPLATES =
  BUILT_IN_TEMPLATES.length >= INTEGRATION_TEMPLATES.length
    ? BUILT_IN_TEMPLATES
    : INTEGRATION_TEMPLATES;

const PROVIDER_LOGOS: Record<
  Extract<GatewayGuardrailTemplatePreview, { kind: "logo" }>["provider"],
  IconComponent
> = {
  aws: AwsColorMark,
  openai: SiOpenai,
  lakera: LakeraMark,
  decision_model: Split,
};

export type GatewayGuardrailTemplateGalleryTab = "built-in" | "integrations";

export type GatewayGuardrailTemplateGalleryProps = {
  activeTab: GatewayGuardrailTemplateGalleryTab;
  onActiveTabChange: (tab: GatewayGuardrailTemplateGalleryTab) => void;
  onSelectTemplate: (template: GatewayGuardrailTemplate) => void;
};

/** Guardrail template picker with Built-in and Integrations tabs, rendered inside `Dialog`. */
export function GatewayGuardrailTemplateGallery({
  activeTab,
  onActiveTabChange,
  onSelectTemplate,
}: GatewayGuardrailTemplateGalleryProps) {
  const handleTabChange = (nextValue: string) => {
    if (nextValue === "built-in" || nextValue === "integrations") {
      onActiveTabChange(nextValue);
    }
  };

  return (
    <>
      <GatewayDialogDescription
        text="Choose what to detect, or"
        link={{ label: "request a new one", href: REQUEST_GUARDRAIL_URL }}
      />
      <Tabs value={activeTab} onValueChange={handleTabChange} layout="fill">
        <Tabs.List
          variant="underline"
          aria-label="Guardrail template categories"
        >
          <Tabs.Trigger
            value="built-in"
            label="Built-in"
            count={BUILT_IN_TEMPLATES.length}
          />
          <Tabs.Trigger
            value="integrations"
            label="Integrations"
            count={INTEGRATION_TEMPLATES.length}
          />
        </Tabs.List>
        <Dialog.Body>
          <div className="grid">
            {/* Hidden sizer keeps modal height constant when switching tabs. */}
            <div
              aria-hidden="true"
              className="pointer-events-none invisible col-start-1 row-start-1 grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              {SIZING_TEMPLATES.map((template) => (
                <TemplateCardContent key={template.id} template={template} />
              ))}
            </div>
            <div className="col-start-1 row-start-1">
              <Tabs.Content value="built-in">
                <TemplateGrid
                  templates={BUILT_IN_TEMPLATES}
                  onSelectTemplate={onSelectTemplate}
                />
              </Tabs.Content>
              <Tabs.Content value="integrations">
                <TemplateGrid
                  templates={INTEGRATION_TEMPLATES}
                  onSelectTemplate={onSelectTemplate}
                />
              </Tabs.Content>
            </div>
          </div>
        </Dialog.Body>
      </Tabs>
    </>
  );
}

type TemplateGridProps = {
  templates: readonly GatewayGuardrailTemplate[];
  onSelectTemplate: (template: GatewayGuardrailTemplate) => void;
};

function TemplateGrid({ templates, onSelectTemplate }: TemplateGridProps) {
  return (
    <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {templates.map((template) => (
        <TemplateCard
          key={template.id}
          template={template}
          onSelect={onSelectTemplate}
        />
      ))}
    </div>
  );
}

type TemplateCardProps = {
  template: GatewayGuardrailTemplate;
  onSelect: (template: GatewayGuardrailTemplate) => void;
};

function TemplateCard({ template, onSelect }: TemplateCardProps) {
  const handleSelect = () => onSelect(template);

  return (
    <GatewayTemplateCard
      name={template.name}
      description={template.description}
      previewHue={template.preview.kind === "logo" ? "neutral" : "violet"}
      preview={toCardPreview(template.preview)}
      onSelect={handleSelect}
    />
  );
}

function TemplateCardContent({
  template,
}: {
  template: GatewayGuardrailTemplate;
}) {
  return (
    <GatewayTemplateCard
      name={template.name}
      description={template.description}
      previewHue={template.preview.kind === "logo" ? "neutral" : "violet"}
      preview={toCardPreview(template.preview)}
    />
  );
}

function toCardPreview(
  preview: GatewayGuardrailTemplatePreview,
): GatewayTemplateCardPreview {
  if (preview.kind === "logo") {
    return {
      kind: "icon",
      icon: PROVIDER_LOGOS[preview.provider],
      scale: preview.provider === "aws" ? "wordmark" : "default",
    };
  }
  return { kind: "chip", label: preview.label, value: preview.value };
}
