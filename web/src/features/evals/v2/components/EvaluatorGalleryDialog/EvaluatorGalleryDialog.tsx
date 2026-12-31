/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useRef, useState } from "react";
import type { EvalTemplateType } from "@langfuse/shared";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { EvaluatorGalleryView } from "@/src/features/evals/v2/components/EvaluatorGalleryView/EvaluatorGalleryView";
import type { GalleryTemplate } from "@/src/features/evals/v2/types/templateGallery";
import { prepareEvaluatorGallery } from "@/src/features/evals/v2/fns/templateGallery/prepareEvaluatorGallery";
import {
  EVALUATOR_GALLERY_ALL_SECTION_KEY,
  EVALUATOR_GALLERY_RECOMMENDED_SECTION_KEY,
} from "@/src/features/evals/v2/constants/evaluatorGallery";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { getEvaluatorCreationAnalyticsProperties } from "@/src/features/evals/v2/fns/evaluators/getEvaluatorCreationAnalyticsProperties";
import { getTemplateSelectionAnalyticsProperties } from "@/src/features/evals/v2/fns/templateGallery/getTemplateSelectionAnalyticsProperties";
import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { api } from "@/src/utils/api";
import {
  useInAppAiAgent,
  useIsInAppAgentLauncherVisible,
} from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

// Search reports once the user pauses typing, so one query is one event.
const SEARCH_CAPTURE_DELAY_MS = 1000;

export function EvaluatorGalleryDialog({
  projectId,
  open,
  onOpenChange,
  onSelectTemplate,
  onCreateFromScratch,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectTemplate: (template: GalleryTemplate) => void;
  onCreateFromScratch: (type: EvalTemplateType) => void;
}) {
  const capture = useEvalCapture();
  const isAssistantLauncherVisible = useIsInAppAgentLauncherVisible();
  const { openAssistant, submit } = useInAppAiAgent();
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const [search, setSearch] = useState("");
  const [activeSection, setActiveSection] = useState<string>(
    EVALUATOR_GALLERY_ALL_SECTION_KEY,
  );
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    new Set(),
  );
  const pendingSearchCapture = useRef<{
    timeout: ReturnType<typeof setTimeout>;
    queryLength: number;
  } | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const projectEvaluators = api.evalsV2.listGallery.useInfiniteQuery(
    {
      projectId,
      limit: 50,
      search: search.trim() || undefined,
    },
    {
      enabled: open && Boolean(projectId),
      getNextPageParam: (lastPage) => lastPage.nextCursor,
      placeholderData: (previous) => previous,
    },
  );
  // One unfiltered row: whether the project has any saved evaluators at all.
  const anyProjectEvaluator = api.evalsV2.listGallery.useInfiniteQuery(
    { projectId, limit: 1 },
    {
      enabled: open && Boolean(projectId),
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    },
  );
  const customTemplates = (
    projectEvaluators.data?.pages.flatMap((page) => page.evaluators) ?? []
  ).flatMap((evaluator) => {
    const latest = evaluator.versions[0];
    return latest
      ? [
          {
            id: evaluator.id,
            name: evaluator.name,
            description: evaluator.description,
            type: evaluator.type,
            sourceCodeLanguage: latest.sourceCodeLanguage,
            updatedAt: evaluator.updatedAt,
            version: latest.version,
            createdByUser: evaluator.createdByUser,
          },
        ]
      : [];
  });
  const { navigationItems, sections } = prepareEvaluatorGallery({
    customTemplates,
    customTemplateCount:
      projectEvaluators.data?.pages[0]?.totalItems ?? customTemplates.length,
    hasCustomTemplates:
      (anyProjectEvaluator.data?.pages[0]?.totalItems ?? 0) > 0,
    search,
    traceEvalsAvailable,
  });
  const flushSearchCapture = () => {
    const pending = pendingSearchCapture.current;
    if (!pending) return;
    clearTimeout(pending.timeout);
    pendingSearchCapture.current = null;
    capture("eval:onboarding_gallery_searched", {
      queryLength: pending.queryLength,
    });
  };
  const handleSearchChange = (nextSearch: string) => {
    setSearch(nextSearch);
    const queryLength = nextSearch.trim().length;
    if (queryLength === 0) {
      flushSearchCapture();
      return;
    }
    if (pendingSearchCapture.current) {
      clearTimeout(pendingSearchCapture.current.timeout);
    }
    pendingSearchCapture.current = {
      queryLength,
      timeout: setTimeout(flushSearchCapture, SEARCH_CAPTURE_DELAY_MS),
    };
  };
  const selectSection = (key: string) => {
    if (key !== activeSection) {
      capture("eval:onboarding_gallery_section_selected", { sectionKey: key });
    }
    setActiveSection(key);
    scrollContainerRef.current?.scrollTo({ top: 0 });
  };
  const handleExpandedChange = (key: string, expanded: boolean) => {
    setExpandedSections((current) => {
      const next = new Set(current);
      if (expanded) next.add(key);
      else next.delete(key);
      return next;
    });
  };
  const handleSelectTemplate = (
    template: GalleryTemplate,
    sectionKey: string,
  ) => {
    flushSearchCapture();
    capture(
      "eval:onboarding_step_completed",
      sectionKey === EVALUATOR_GALLERY_RECOMMENDED_SECTION_KEY
        ? {
            stepName: "suggestion_selected",
            surface: "gallery",
            ...getTemplateSelectionAnalyticsProperties(template),
          }
        : {
            stepName: "template_selected",
            surface: "gallery",
            sectionKey,
            ...getTemplateSelectionAnalyticsProperties(template),
          },
    );
    const evaluatorType =
      template.source === "managed" ? template.evaluator.type : template.type;
    const creationSource =
      template.source === "managed"
        ? { type: "managed" as const, templateKey: template.key }
        : { type: "custom" as const };
    capture(
      "evaluators:gallery_creation_source_select",
      getEvaluatorCreationAnalyticsProperties({
        evaluatorType,
        creationSource,
      }),
    );
    onSelectTemplate(template);
  };
  const handleCreateFromScratch = (evaluatorType: EvalTemplateType) => {
    flushSearchCapture();
    capture("eval:onboarding_step_completed", {
      stepName: "new_from_scratch_selected",
      surface: "gallery",
      evaluatorType,
    });
    capture(
      "evaluators:gallery_creation_source_select",
      getEvaluatorCreationAnalyticsProperties({
        evaluatorType,
        creationSource: { type: "scratch" },
      }),
    );
    onCreateFromScratch(evaluatorType);
  };
  const handleBuildWithAi = async (prompt: string) => {
    flushSearchCapture();
    const openedAssistant = openAssistant("evaluator_gallery");
    // False means the enable-AI-features dialog took over; keep the gallery.
    const sent = openedAssistant
      ? await submit(prompt, {
          newConversation: true,
          entryPoint: "evaluator-gallery",
        }).catch(() => false)
      : false;
    capture("evaluators:gallery_build_with_ai", {
      promptLength: prompt.length,
      openedAssistant,
      sent,
    });
    // The assistant window sits below dialogs, so the gallery has to close.
    if (sent) onOpenChange(false);
    return sent;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex h-[calc(100dvh-1rem)] max-h-[calc(100dvh-1rem)] w-[calc(100vw-1rem)] max-w-none flex-col gap-0 rounded-lg p-0 sm:h-[80dvh] sm:max-h-[85vh] sm:w-[70vw]"
        closeOnInteractionOutside
        onOpenAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader className="p-3 sm:p-4 [&>div]:items-start [&>div]:text-left [&>div>button]:-mt-1 [&>div>button]:-mr-2 [&>div>button]:flex [&>div>button]:size-8 [&>div>button]:items-center [&>div>button]:justify-center">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <DialogTitle className="text-lg sm:text-xl">
                Add an evaluator
              </DialogTitle>
              <DialogDescription>
                Pick a template or start from scratch.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>
        <EvaluatorGalleryView
          search={search}
          onSearchChange={handleSearchChange}
          navigationItems={navigationItems}
          activeSection={activeSection}
          onSelectSection={selectSection}
          sections={sections}
          expandedSections={expandedSections}
          onExpandedChange={handleExpandedChange}
          onSelectTemplate={handleSelectTemplate}
          onCreateFromScratch={handleCreateFromScratch}
          scrollContainerRef={scrollContainerRef}
          isLoading={projectEvaluators.isPending}
          hasMoreProjectTemplates={projectEvaluators.hasNextPage}
          isLoadingMoreProjectTemplates={projectEvaluators.isFetchingNextPage}
          onLoadMoreProjectTemplates={projectEvaluators.fetchNextPage}
          showTarget={traceEvalsAvailable}
          errorMessage={
            projectEvaluators.isError
              ? projectEvaluators.error.message
              : undefined
          }
          onBuildWithAi={
            isAssistantLauncherVisible ? handleBuildWithAi : undefined
          }
        />
      </DialogContent>
    </Dialog>
  );
}
