import { StringParam, useQueryParam } from "use-query-params";
import { ErrorPage } from "@/src/components/ErrorPage";
import { NewPromptForm } from "@/src/features/prompts/components/NewPromptForm/NewPromptForm";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api, shouldRetryResourceQuery } from "@/src/utils/api";
import Page from "@/src/components/layouts/Page";

export const NewPrompt = () => {
  const projectId = useProjectIdFromURL();
  const [initialPromptId] = useQueryParam("promptId", StringParam);

  const {
    data: initialPrompt,
    isPending,
    isError,
  } = api.prompts.byId.useQuery(
    {
      projectId: projectId as string, // Typecast as query is enabled only when projectId is present
      id: initialPromptId ?? "",
    },
    {
      enabled: Boolean(initialPromptId && projectId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
  );

  if (initialPromptId && isPending) {
    return <div className="p-3">Loading...</div>;
  }

  if (initialPromptId && !initialPrompt) {
    return (
      <ErrorPage
        title={
          isError ? "Couldn't load prompt version" : "Prompt version not found"
        }
        message={
          isError
            ? "Reload the page to try again."
            : "Choose another version from the prompt history."
        }
        additionalButton={{
          label: "Back to prompts",
          href: `/project/${projectId}/prompts`,
          variant: "primary",
        }}
      />
    );
  }

  const breadcrumb: { name: string; href?: string }[] = [
    {
      name: "Prompts",
      href: `/project/${projectId}/prompts/`,
    },
    {
      name: "New prompt",
    },
  ];

  if (initialPrompt) {
    breadcrumb.pop(); // Remove "New prompt"
    breadcrumb.push(
      {
        name: initialPrompt.name,
        href: `/project/${projectId}/prompts/${encodeURIComponent(initialPrompt.name)}`,
      },
      { name: "New version" },
    );
  }

  return (
    <Page
      withPadding
      scrollable
      headerProps={{
        title: initialPrompt
          ? `${initialPrompt.name} \u2014 New version`
          : "Create new prompt",
        help: {
          description:
            "Manage and version your prompts in Langfuse. Edit and update them via the UI and SDK. Retrieve the production version via the SDKs. Learn more in the docs.",
          href: "https://langfuse.com/docs/prompts",
        },
        breadcrumb: breadcrumb,
      }}
    >
      {initialPrompt ? (
        <p className="text-muted-foreground text-sm">
          Prompts are immutable in Langfuse. To update a prompt, create a new
          version.
        </p>
      ) : null}
      <div className="my-8">
        <NewPromptForm {...{ initialPrompt }} />
      </div>
    </Page>
  );
};
