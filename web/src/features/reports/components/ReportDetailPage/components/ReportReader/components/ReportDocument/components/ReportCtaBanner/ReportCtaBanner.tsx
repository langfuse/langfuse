import { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Sparkles,
  TerminalIcon,
} from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { PromptActions } from "@/src/features/open-in-agent/components/PromptActions/PromptActions";
import type { AgentTool } from "@/src/features/open-in-agent/types";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { assertUnreachable } from "@/src/utils/types";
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
  onOpenedInAgent,
}: {
  resolvedPrompt: string;
  codingAgent: ReportCodingAgentCtaConfig;
  isPreviewOpen: boolean;
  onTogglePreview: () => void;
  onOpenedInAgent: () => void;
}) {
  const { copy, isCopied } = useCopyToClipboard();

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <PromptActions
        prompt={resolvedPrompt}
        isCopied={isCopied}
        rememberedTool={codingAgent.rememberedTool}
        onCopy={() => {
          copy(resolvedPrompt).catch(() => undefined);
        }}
        onOpenIn={(tool, href) => {
          onOpenedInAgent();
          codingAgent.onOpenIn(tool, href);
        }}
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
  const [isOpenInHintShown, setIsOpenInHintShown] = useState(false);
  const { title, description, action } = block.props;
  const resolvedPrompt = buildReportCtaPrompt({
    kind: action.kind,
    prompt: action.prompt,
    context: promptContext,
  });

  const eyebrow = (() => {
    if (action.kind === "halo") {
      return { icon: Sparkles, label: "Ask Halo" };
    }
    if (action.kind === "coding_agent") {
      return { icon: TerminalIcon, label: "Coding agent" };
    }
    return assertUnreachable(action);
  })();
  const EyebrowIcon = eyebrow.icon;

  return (
    <div className="ph-no-capture bg-surface-section border-border/80 flex w-full min-w-0 flex-col rounded-xl border px-4 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs leading-tight">
            <EyebrowIcon size="sm" color="inherit" aria-hidden />
            <span>{eyebrow.label}</span>
          </span>
          <p className="text-foreground text-sm leading-tight font-bold">
            {title}
          </p>
          {description ? (
            <p className="text-muted-foreground text-xs leading-relaxed">
              {description}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center">
          {action.kind === "halo" ? (
            <HaloCtaAction
              label={action.label ?? "Ask Halo"}
              resolvedPrompt={resolvedPrompt}
              halo={cta.halo}
            />
          ) : (
            <CodingAgentCtaActions
              resolvedPrompt={resolvedPrompt}
              codingAgent={cta.codingAgent}
              isPreviewOpen={isPreviewOpen}
              onTogglePreview={() => {
                setIsPreviewOpen((open) => !open);
              }}
              onOpenedInAgent={() => {
                setIsOpenInHintShown(true);
              }}
            />
          )}
        </div>
      </div>
      {action.kind === "coding_agent" && isOpenInHintShown ? (
        <p className="text-muted-foreground mt-2 text-xs">
          Nothing happened? Copy the prompt instead.
        </p>
      ) : null}
      {action.kind === "coding_agent" && isPreviewOpen ? (
        <div className="border-border/60 mt-3 border-t pt-3">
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
