import { useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { AlertCircle } from "@langfuse/icons";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { signOutCleanly } from "@/src/features/auth/lib/signOut";
import { reportError } from "@/src/utils/reportError";
import { stripBasePath } from "@/src/utils/redirect";

type ErrorPageButton =
  | {
      label: string;
      href: string;
      variant?: "primary" | "secondary" | "outline";
    }
  | {
      label: string;
      onClick: () => void;
      variant?: "primary" | "secondary" | "outline";
      isLoading?: boolean;
    };

type ErrorPageProps = {
  title?: string;
  message: string;
  /** Shows a "Switch account" action for authenticated users that signs out and returns to the current path. */
  showSwitchAccount?: boolean;
} & (
  | {
      additionalButton?: ErrorPageButton;
      additionalButtons?: never;
    }
  | {
      additionalButton?: never;
      additionalButtons?: readonly ErrorPageButton[];
    }
);

export const ErrorPage = ({
  title = "Error",
  message,
  showSwitchAccount = false,
  additionalButton,
  additionalButtons,
}: ErrorPageProps) => {
  const session = useSession();
  const router = useRouter();
  const [isSwitchingAccount, setIsSwitchingAccount] = useState(false);
  const [switchAccountError, setSwitchAccountError] = useState<string | null>(
    null,
  );
  const newTargetPath = stripBasePath(router.asPath || "/");
  // Only include targetPath if it's not the root (since "/" is the default anyway)
  const targetPathQuery =
    newTargetPath !== "/"
      ? `?targetPath=${encodeURIComponent(newTargetPath)}`
      : "";
  const buttons =
    additionalButtons ?? (additionalButton ? [additionalButton] : []);

  const handleSwitchAccount = () => {
    setSwitchAccountError(null);
    setIsSwitchingAccount(true);
    const isAuthRoute =
      router.pathname === "/auth/sign-in" ||
      router.pathname === "/auth/sign-up";
    signOutCleanly(
      isAuthRoute
        ? { callbackPath: router.asPath }
        : { targetPath: router.asPath },
    ).catch((error) => {
      reportError(error, { area: "auth.signOut" });
      setSwitchAccountError("Could not sign out. Please try again.");
      setIsSwitchingAccount(false);
    });
  };

  return (
    <div className="flex h-full flex-col items-center justify-center">
      <AlertCircle __rawClassName="text-dark-red mb-4 h-12 w-12" />
      <h1 className="mb-4 text-xl font-bold">{title}</h1>
      <p className="ph-no-capture mb-6 text-center">{message}</p>
      <div className="flex gap-3">
        {session.status === "unauthenticated" ? (
          <Button
            text="Sign In"
            onClick={() => router.push(`/auth/sign-in${targetPathQuery}`)}
          />
        ) : null}
        {showSwitchAccount && session.status === "authenticated" ? (
          <Button
            variant="primary"
            text="Switch account"
            loading={isSwitchingAccount}
            onClick={handleSwitchAccount}
          />
        ) : null}
        {buttons.map((button) => {
          if ("onClick" in button) {
            return (
              <Button
                key={button.label}
                variant={button.variant ?? "secondary"}
                text={button.label}
                loading={button.isLoading}
                onClick={button.onClick}
              />
            );
          }
          return (
            <Button
              key={button.label}
              variant={button.variant ?? "secondary"}
              text={button.label}
              href={button.href}
            />
          );
        })}
      </div>
      {showSwitchAccount ? (
        <div className={switchAccountError ? "mt-3" : undefined}>
          <FormError announce message={switchAccountError} />
        </div>
      ) : null}
    </div>
  );
};
