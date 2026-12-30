import { type GetServerSideProps } from "next";

const TracesSetupRedirect = () => null;

export default TracesSetupRedirect;

// A page, not a next.config redirect: those skip client-side navigation, which would open "setup" as a trace id.
/** The tracing setup lives on Traces: the old address forwards there with its query. Next adds the base path, on the server and on client navigation. */
export const getServerSideProps: GetServerSideProps = async ({
  params,
  resolvedUrl,
}) => {
  const projectId = params?.projectId;
  if (typeof projectId !== "string") return { notFound: true };

  const { search } = new URL(resolvedUrl, "https://langfuse.invalid");
  return {
    redirect: {
      destination: `/project/${encodeURIComponent(projectId)}/traces${search}`,
      permanent: false,
    },
  };
};
