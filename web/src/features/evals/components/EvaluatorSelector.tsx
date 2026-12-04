/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import {
  EvalTemplateSourceCodeLanguage,
  EvalTemplateType,
  type EvalTemplate,
} from "@langfuse/shared";
import { AlertCircle } from "@langfuse/icons";
import {
  InputCommand,
  InputCommandEmpty,
  InputCommandGroup,
  InputCommandInput,
  InputCommandItem,
  InputCommandList,
  InputCommandSeparator,
} from "@/src/components/ui/input-command";
import { useState } from "react";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { MissingModelHoverCard } from "@/src/features/evals/components/MissingModelHoverCard/MissingModelHoverCard";
import { useSingleTemplateValidation } from "@/src/features/evals/hooks/useSingleTemplateValidation";
import { getMaintainer } from "@/src/features/evals/utils/typeHelpers";
import { MaintainerTooltip } from "@/src/features/evals/components/MaintainerTooltip";
import { useIsCodeEvalEnabled } from "@/src/features/evals/hooks/useIsCodeEvalEnabled";
import { shouldShowEvalTemplate } from "@/src/features/evals/utils/code-eval-template-utils";
import { SiPython, SiTypescript } from "@langfuse/icons/si";

const CodeTemplateLanguageIcon = ({
  sourceCodeLanguage,
}: {
  sourceCodeLanguage:
    | typeof EvalTemplateSourceCodeLanguage.TYPESCRIPT
    | typeof EvalTemplateSourceCodeLanguage.PYTHON;
}) => {
  const language = {
    [EvalTemplateSourceCodeLanguage.TYPESCRIPT]: {
      Icon: SiTypescript,
      title: "TypeScript",
    },
    [EvalTemplateSourceCodeLanguage.PYTHON]: {
      Icon: SiPython,
      title: "Python",
    },
  }[sourceCodeLanguage];

  const { Icon } = language;

  return (
    <span
      title={language.title}
      aria-label={language.title}
      className="text-muted-foreground ml-1 inline-flex shrink-0"
    >
      <Icon size="base" aria-hidden="true" />
    </span>
  );
};

const getCodeTemplateLanguageTitle = (
  sourceCodeLanguage: EvalTemplate["sourceCodeLanguage"],
) => {
  if (sourceCodeLanguage === EvalTemplateSourceCodeLanguage.PYTHON) {
    return "Python";
  }
  if (sourceCodeLanguage === EvalTemplateSourceCodeLanguage.TYPESCRIPT) {
    return "TypeScript";
  }
  return "Code";
};

const TemplatePreviewTooltipContent = ({
  template,
}: {
  template: EvalTemplate;
}) => {
  if (template.type === EvalTemplateType.CODE) {
    return (
      <>
        <p className="mb-1 font-bold">
          {getCodeTemplateLanguageTitle(template.sourceCodeLanguage)} source
        </p>
        <pre className="text-muted-foreground text-xs wrap-break-word whitespace-pre-wrap">
          {template.sourceCode}
        </pre>
      </>
    );
  }

  return (
    <>
      <p className="mb-1 font-bold">Evaluation prompt</p>
      <pre className="text-muted-foreground text-xs wrap-break-word whitespace-pre-wrap">
        {template.prompt}
      </pre>
    </>
  );
};

interface EvaluatorSelectorProps {
  projectId: string;
  evalTemplates: EvalTemplate[];
  showMissingProviderWarning?: boolean;
  onTemplateSelect: (
    templateId: string,
    name: string,
    version?: number,
  ) => void;
}

export function EvaluatorSelector({
  projectId,
  evalTemplates,
  showMissingProviderWarning = true,
  onTemplateSelect,
}: EvaluatorSelectorProps) {
  const [search, setSearch] = useState("");
  const codeEvalCapabilities = useIsCodeEvalEnabled();
  const visibleEvalTemplates = evalTemplates.filter((template) =>
    shouldShowEvalTemplate(template, codeEvalCapabilities),
  );

  // latestTemplates already returns one row per evaluator family.
  const matchesSearch = (template: EvalTemplate) =>
    template.name.toLowerCase().includes(search.toLowerCase());
  const filteredTemplates = {
    langfuse: visibleEvalTemplates
      .filter((template) => !template.projectId && matchesSearch(template))
      .sort((templateA, templateB) => {
        // No partner comes before partner
        if (!templateA.partner && templateB.partner) return -1;
        if (templateA.partner && !templateB.partner) return 1;

        return templateA.name.localeCompare(templateB.name);
      }),
    custom: visibleEvalTemplates
      .filter((template) => template.projectId && matchesSearch(template))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };

  // Check if we have results
  const hasResults =
    filteredTemplates.langfuse.length > 0 ||
    filteredTemplates.custom.length > 0;
  const { isTemplateInvalid } = useSingleTemplateValidation({
    projectId,
    enabled: showMissingProviderWarning,
  });

  return (
    <InputCommand className="flex h-full flex-col border-none">
      <InputCommandInput
        placeholder="Search evaluators..."
        className="h-9 px-0"
        value={search}
        onValueChange={setSearch}
        variant="bottom"
      />
      <InputCommandList className="max-h-full flex-1 overflow-y-auto">
        {!hasResults && (
          <InputCommandEmpty>No evaluator found.</InputCommandEmpty>
        )}

        {filteredTemplates.custom.length > 0 && (
          <>
            <InputCommandGroup heading="Custom evaluators">
              {filteredTemplates.custom.map((template) => {
                const isInvalid = isTemplateInvalid(template);

                return (
                  <InputCommandItem
                    key={`custom-${template.id}`}
                    disabled={isInvalid}
                    onSelect={() => {
                      onTemplateSelect(
                        template.id,
                        template.name,
                        template.version,
                      );
                    }}
                  >
                    <CustomTooltip
                      hideWhenDetached
                      width="responsiveFixed"
                      overflow="scroll"
                      placement="right"
                      content={
                        <div className="ph-no-capture max-h-[70dvh] overflow-y-auto">
                          <TemplatePreviewTooltipContent template={template} />
                        </div>
                      }
                    >
                      {({ getTriggerProps }) => (
                        <div
                          {...getTriggerProps()}
                          className="flex min-w-0 items-center"
                        >
                          <span className="truncate" title={template.name}>
                            {template.name}
                          </span>
                          {template.type === EvalTemplateType.CODE &&
                          (template.sourceCodeLanguage ===
                            EvalTemplateSourceCodeLanguage.TYPESCRIPT ||
                            template.sourceCodeLanguage ===
                              EvalTemplateSourceCodeLanguage.PYTHON) ? (
                            <CodeTemplateLanguageIcon
                              sourceCodeLanguage={template.sourceCodeLanguage}
                            />
                          ) : null}
                        </div>
                      )}
                    </CustomTooltip>
                    {isInvalid && (
                      <MissingModelHoverCard projectId={projectId}>
                        {({ getTriggerProps }) => (
                          <button
                            type="button"
                            className="rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"
                            aria-label="Why is an evaluation model required?"
                            {...getTriggerProps({
                              onClick: (event) => event.stopPropagation(),
                              onKeyDown: (event) => {
                                if (
                                  event.key === "Enter" ||
                                  event.key === " "
                                ) {
                                  event.stopPropagation();
                                }
                              },
                            })}
                          >
                            <AlertCircle
                              size="base"
                              __rawClassName="ml-1 text-yellow-500"
                              aria-hidden="true"
                            />
                          </button>
                        )}
                      </MissingModelHoverCard>
                    )}
                  </InputCommandItem>
                );
              })}
            </InputCommandGroup>
            {filteredTemplates.custom.length > 0 && <InputCommandSeparator />}
          </>
        )}

        {filteredTemplates.langfuse.length > 0 && (
          <InputCommandGroup heading="Langfuse managed evaluators">
            {filteredTemplates.langfuse.map((template) => {
              const isInvalid = isTemplateInvalid(template);

              return (
                <InputCommandItem
                  key={`langfuse-${template.id}`}
                  disabled={isInvalid}
                  onSelect={() => {
                    onTemplateSelect(
                      template.id,
                      template.name,
                      template.version,
                    );
                  }}
                >
                  <div className="mr-1 flex min-w-0">
                    <CustomTooltip
                      hideWhenDetached
                      width="responsiveFixed"
                      overflow="scroll"
                      placement="right"
                      content={
                        <div className="ph-no-capture max-h-[70dvh] overflow-y-auto">
                          <TemplatePreviewTooltipContent template={template} />
                        </div>
                      }
                    >
                      {({ getTriggerProps }) => (
                        <div
                          {...getTriggerProps()}
                          className="flex min-w-0 items-center"
                        >
                          <span className="truncate" title={template.name}>
                            {template.name}
                          </span>
                          {template.type === EvalTemplateType.CODE &&
                          (template.sourceCodeLanguage ===
                            EvalTemplateSourceCodeLanguage.TYPESCRIPT ||
                            template.sourceCodeLanguage ===
                              EvalTemplateSourceCodeLanguage.PYTHON) ? (
                            <CodeTemplateLanguageIcon
                              sourceCodeLanguage={template.sourceCodeLanguage}
                            />
                          ) : null}
                        </div>
                      )}
                    </CustomTooltip>
                  </div>
                  <MaintainerTooltip maintainer={getMaintainer(template)} />
                  {isInvalid && (
                    <MissingModelHoverCard projectId={projectId}>
                      {({ getTriggerProps }) => (
                        <button
                          type="button"
                          className="rounded-sm focus-visible:ring-2 focus-visible:outline-hidden"
                          aria-label="Why is an evaluation model required?"
                          {...getTriggerProps({
                            onClick: (event) => event.stopPropagation(),
                            onKeyDown: (event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.stopPropagation();
                              }
                            },
                          })}
                        >
                          <AlertCircle
                            size="base"
                            __rawClassName="ml-1 text-yellow-500"
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </MissingModelHoverCard>
                  )}
                </InputCommandItem>
              );
            })}
          </InputCommandGroup>
        )}
      </InputCommandList>
    </InputCommand>
  );
}
