import Head from "next/head";
import { useRouter } from "next/router";

import { ConnectedOAuthConsent } from "@/src/features/oauth/components/ConnectedOAuthConsent";

export default function OAuthConsentPage() {
  const { uid } = useRouter().query;

  return (
    <>
      <Head>
        <title>Authorize application | Langfuse</title>
      </Head>
      <div className="flex min-h-full flex-1 flex-col justify-center px-4 py-8">
        <div className="mx-auto w-full sm:max-w-[540px]">
          {typeof uid === "string" ? <ConnectedOAuthConsent uid={uid} /> : null}
        </div>
      </div>
    </>
  );
}
