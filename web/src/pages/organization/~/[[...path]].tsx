import { OrganizationLandingService } from "@/src/features/organizations/server/organizationLandingService";
import { sentinelGetServerSideProps } from "@/src/server/utils/sentinelRedirect";

/** RedirectToLandingOrganization renders nothing; all logic runs in getServerSideProps. */
const RedirectToLandingOrganization = () => null;
export default RedirectToLandingOrganization;

/** getServerSideProps resolves the organization sentinel to the org the app root opens: the last visited project's org, else the newest non-demo org. */
export const getServerSideProps = sentinelGetServerSideProps(
  "/organization",
  (session, lastProjectId) =>
    new OrganizationLandingService(session).landingOrganizationId(
      lastProjectId,
    ),
);
