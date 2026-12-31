import { OAuthConsentCard } from "@/src/features/oauth/components/OAuthConsentCard";

/** OAuthConsentError replaces the consent card when the request cannot be shown. */
export function OAuthConsentError({
  title,
  message,
}: {
  title: string;
  message: string;
}) {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <OAuthConsentCard.Logo />
      <div className="bg-card flex w-full flex-col gap-2 rounded-lg border px-6 py-6 shadow-sm">
        <h1 className="text-primary text-xl font-bold tracking-tight">
          {title}
        </h1>
        <p role="alert" className="text-muted-foreground text-sm">
          {message}
        </p>
        <p className="text-muted-foreground text-xs">You can close this tab.</p>
      </div>
    </div>
  );
}
