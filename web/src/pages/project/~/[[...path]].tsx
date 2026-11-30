import { sentinelGetServerSideProps } from "@/src/server/utils/sentinelRedirect";

/** RedirectToFirstProject renders nothing; all logic runs in getServerSideProps. */
const RedirectToFirstProject = () => null;
export default RedirectToFirstProject;

/** getServerSideProps resolves the project sentinel to the last visited project, else the first accessible project. */
export const getServerSideProps = sentinelGetServerSideProps(
  "/project",
  (session, lastProjectId) => {
    const projects =
      session.user?.organizations.flatMap((org) => org.projects) ?? [];
    return (
      projects.find((project) => project.id === lastProjectId)?.id ??
      projects.at(0)?.id
    );
  },
);
