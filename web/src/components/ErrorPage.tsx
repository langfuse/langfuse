import { Button } from "@/src/components/design-system/Button/Button";
import { AlertCircle } from "@langfuse/icons";
import { useSession } from "next-auth/react";
import { useRouter } from "next/router";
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
  additionalButton,
  additionalButtons,
}: ErrorPageProps) => {
  const session = useSession();
  const router = useRouter();
  const newTargetPath = stripBasePath(router.asPath || "/");
  // Only include targetPath if it's not the root (since "/" is the default anyway)
  const targetPathQuery =
    newTargetPath !== "/"
      ? `?targetPath=${encodeURIComponent(newTargetPath)}`
      : "";
  const buttons =
    additionalButtons ?? (additionalButton ? [additionalButton] : []);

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
    </div>
  );
};
