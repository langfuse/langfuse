import Head from "next/head";
import { useRouter } from "next/router";

import { LangfuseWordmark } from "@/src/components/design-system/LangfuseWordmark/LangfuseWordmark";
import { ConnectedOAuthConsent } from "@/src/features/oauth/components/ConnectedOAuthConsent";

export default function OAuthConsentPage() {
  const router = useRouter();
  const uid = typeof router.query.uid === "string" ? router.query.uid : null;

  return (
    <>
      <Head>
        <title>Authorize application | Langfuse</title>
      </Head>
      <div className="flex min-h-full flex-1 flex-col justify-center gap-8 px-6 py-12">
        <div className="mx-auto w-fit">
          <LangfuseWordmark />
        </div>
        <div className="mx-auto w-full max-w-md">
          {uid ? (
            <ConnectedOAuthConsent
              uid={uid}
              errorCode={
                typeof router.query.error === "string"
                  ? router.query.error
                  : undefined
              }
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
