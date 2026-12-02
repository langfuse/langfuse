import { Button } from "@/src/components/design-system/Button/Button";
import { AlertCircle } from "@langfuse/icons";
import { useMemo } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { stripBasePath } from "@/src/utils/redirect";

function isExternalHref(href: string) {
  return href.startsWith("https://") || href.startsWith("http://");
}

export const ErrorPage = ({
  title = "Error",
  message,
  additionalButton,
}: {
  title?: string;
  message: string;
  additionalButton?:
    | {
        label: string;
        href: string;
      }
    | {
        label: string;
        onClick: () => void;
      };
}) => {
  const session = useSession();
  const router = useRouter();
  const newTargetPath = stripBasePath(router.asPath || "/");
  // Only include targetPath if it's not the root (since "/" is the default anyway)
  const targetPathQuery =
    newTargetPath !== "/"
      ? `?targetPath=${encodeURIComponent(newTargetPath)}`
      : "";

  const additionalHrefButton = useMemo(() => {
    if (!additionalButton || "onClick" in additionalButton) {
      return null;
    }

    const { href, label } = additionalButton;

    if (isExternalHref(href)) {
      return (
        <Button
          text={label}
          variant="secondary"
          onClick={() => {
            // eslint-disable-next-line @repo/no-location-navigation -- same-tab navigation to external docs; design-system Button href opens a new tab
            window.location.assign(href);
          }}
        />
      );
    }

    return <Button text={label} variant="secondary" href={href} />;
  }, [additionalButton]);

  return (
    <div className="flex h-full flex-col items-center justify-center">
      <AlertCircle __rawClassName="text-dark-red mb-4 h-12 w-12" />
      <h1 className="mb-4 text-xl font-bold">{title}</h1>
      <p className="mb-6 text-center">{message}</p>
      <div className="flex gap-3">
        {session.status === "unauthenticated" ? (
          <Button
            text="Sign In"
            onClick={() => router.push(`/auth/sign-in${targetPathQuery}`)}
          />
        ) : null}
        {additionalButton && "onClick" in additionalButton ? (
          <Button
            text={additionalButton.label}
            variant="secondary"
            onClick={additionalButton.onClick}
          />
        ) : null}
        {additionalHrefButton}
      </div>
    </div>
  );
};
