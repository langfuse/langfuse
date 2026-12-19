import type { GetServerSideProps } from "next";

/**
 * Alias kept for one release (ADR D5).
 * Prefer `/settings/integrations/otlp-exporter`.
 */
export const getServerSideProps: GetServerSideProps = async (ctx) => {
  const projectId = ctx.params?.projectId;
  if (typeof projectId !== "string") {
    return { notFound: true };
  }
  return {
    redirect: {
      destination: `/project/${projectId}/settings/integrations/otlp-exporter`,
      permanent: false,
    },
  };
};

export default function OtlpEnrichmentRedirectPage() {
  return null;
}
