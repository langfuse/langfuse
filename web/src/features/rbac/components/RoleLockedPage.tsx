import { Banner } from "@/src/components/design-system/Banner/Banner";

/** A page the user's role can't open, and who can change their role. */
export const RoleLockedPage = () => {
  return (
    <div className="flex h-full w-full items-center justify-center p-6">
      <div className="w-full max-w-md">
        <Banner title="No access">
          Your role can&apos;t open this page. Ask an admin to change your role.
        </Banner>
      </div>
    </div>
  );
};
