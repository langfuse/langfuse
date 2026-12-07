import { type ReactNode } from "react";

import { LangfuseWordmark } from "@/src/components/design-system/LangfuseWordmark/LangfuseWordmark";

/** OAuthPageShell is the centered, navigation-free card the OAuth consent pages render in. */
export function OAuthPageShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col py-6 sm:min-h-full sm:justify-start sm:px-6 sm:py-12 lg:px-8">
      <div className="flex items-center justify-center gap-2 sm:mx-auto sm:w-full sm:max-w-md">
        <LangfuseWordmark />
      </div>
      <div className="bg-card mt-6 flex flex-col gap-6 rounded-lg px-6 py-6 shadow-sm sm:mx-auto sm:mt-16 sm:w-full sm:max-w-[480px] sm:px-12 sm:py-10">
        {children}
      </div>
    </div>
  );
}
