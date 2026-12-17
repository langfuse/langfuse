import { LangfuseIcon } from "@/src/components/design-system/LangfuseIcon/LangfuseIcon";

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
      <div className="bg-card flex size-10 items-center justify-center rounded-full border shadow-sm">
        <LangfuseIcon size={32} alt="" />
      </div>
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
