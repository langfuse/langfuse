import { type GetServerSideProps } from "next";

export const getServerSideProps: GetServerSideProps = async ({ params }) => {
  const { projectId, automationId } = params ?? {};
  if (typeof projectId !== "string" || typeof automationId !== "string") {
    return { notFound: true };
  }

  return {
    redirect: {
      destination: `/project/${encodeURIComponent(projectId)}/settings/halo-automations?automationId=${encodeURIComponent(automationId)}`,
      permanent: false,
    },
  };
};

export default function LegacyHaloAutomationDetailPage() {
  return null;
}
