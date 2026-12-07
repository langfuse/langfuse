import Head from "next/head";

import { ConnectedOAuthConsent } from "@/src/features/oauth/components/ConnectedOAuthConsent";

export default function OAuthConsentPage() {
  return (
    <>
      <Head>
        <title>Authorize application | Langfuse</title>
      </Head>
      <ConnectedOAuthConsent />
    </>
  );
}
