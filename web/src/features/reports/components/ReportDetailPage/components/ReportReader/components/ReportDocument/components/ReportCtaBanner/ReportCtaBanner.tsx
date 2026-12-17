import { useState } from "react";
import { ChevronDown, ChevronUp, Sparkles } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { PromptActions } from "@/src/features/open-in-agent/components/PromptActions/PromptActions";
import type { AgentTool } from "@/src/features/open-in-agent/types";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { type ReportBlock } from "@/src/features/reports/schema";
import {
  buildReportCtaPrompt,
  type ReportCtaPromptContext,
} from "../../../../fns/buildReportCtaPrompt";

type ReportHaloCtaConfig =
  | { status: "ready"; onPrefill: (prompt: string) => void }
  | { status: "unavailable"; reason: string };

type ReportCodingAgentCtaConfig = {
  rememberedTool: AgentTool | null;
  onOpenIn: (tool: AgentTool, href: string) => void;
};

export type ReportCtaConfig = {
  halo: ReportHaloCtaConfig;
  codingAgent: ReportCodingAgentCtaConfig;
};

type CtaBlock = Extract<ReportBlock, { schema: "cta@1" }>;

function CodingAgentCtaActions({
  resolvedPrompt,
  codingAgent,
  isPreviewOpen,
  onTogglePreview,
}: {
  resolvedPrompt: string;
  codingAgent: ReportCodingAgentCtaConfig;
  isPreviewOpen: boolean;
  onTogglePreview: () => void;
}) {
  const { copy, isCopied } = useCopyToClipboard();

  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
      <PromptActions
        prompt={resolvedPrompt}
        isCopied={isCopied}
        rememberedTool={codingAgent.rememberedTool}
        primaryAction="agent"
        onCopy={() => {
          copy(resolvedPrompt).catch(() => undefined);
        }}
        onOpenIn={codingAgent.onOpenIn}
      />
      <Button
        variant="ghost"
        size="sm"
        icon={isPreviewOpen ? ChevronUp : ChevronDown}
        text={isPreviewOpen ? "Hide prompt" : "Preview prompt"}
        aria-expanded={isPreviewOpen}
        onClick={onTogglePreview}
      />
    </div>
  );
}

function HaloCtaAction({
  label,
  resolvedPrompt,
  halo,
}: {
  label: string;
  resolvedPrompt: string;
  halo: ReportHaloCtaConfig;
}) {
  if (halo.status === "unavailable") {
    return (
      <Tooltip label={halo.reason}>
        {({ getTriggerProps }) => (
          <span {...getTriggerProps()} className="inline-flex">
            <Button
              variant="primary"
              size="sm"
              icon={Sparkles}
              text={label}
              disabled
            />
          </span>
        )}
      </Tooltip>
    );
  }

  return (
    <Button
      variant="primary"
      size="sm"
      icon={Sparkles}
      text={label}
      onClick={() => {
        halo.onPrefill(resolvedPrompt);
      }}
    />
  );
}

export function ReportCtaBanner({
  block,
  promptContext,
  cta,
}: {
  block: CtaBlock;
  promptContext: ReportCtaPromptContext;
  cta: ReportCtaConfig;
}) {
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const { title, description, action } = block.props;
  const resolvedPrompt = buildReportCtaPrompt({
    kind: action.kind,
    prompt: action.prompt,
    context: promptContext,
  });

  const copyBlock = (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <p className="text-foreground text-base leading-snug font-bold">
        {title}
      </p>
      {description ? (
        <p className="text-muted-foreground text-sm leading-relaxed">
          {description}
        </p>
      ) : null}
    </div>
  );

  if (action.kind === "halo") {
    return (
      <div className="ph-no-capture bg-surface-section border-border/80 flex w-full min-w-0 flex-wrap items-center justify-between gap-4 rounded-xl border px-5 py-4">
        {copyBlock}
        <div className="flex shrink-0 items-center">
          <HaloCtaAction
            label={action.label ?? "Ask Halo"}
            resolvedPrompt={resolvedPrompt}
            halo={cta.halo}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="ph-no-capture bg-surface-section border-border/80 flex w-full min-w-0 flex-col rounded-xl border px-5 py-4">
      {copyBlock}
      <CodingAgentCtaActions
        resolvedPrompt={resolvedPrompt}
        codingAgent={cta.codingAgent}
        isPreviewOpen={isPreviewOpen}
        onTogglePreview={() => {
          setIsPreviewOpen((open) => !open);
        }}
      />
      {isPreviewOpen ? (
        <div className="text-muted-foreground mt-3.5">
          <CodeSection
            variant="outline"
            content={resolvedPrompt}
            isCopyable={false}
            shouldWrapLines
          />
        </div>
      ) : null}
    </div>
  );
}
