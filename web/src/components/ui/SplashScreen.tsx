/* eslint-disable @repo/no-margin-on-root-elements */
import React, { useState } from "react";
import { cn } from "@/src/utils/tailwind";
import Image from "next/image";
import { type IconComponent } from "@langfuse/icons";
import { ActionButton } from "@/src/components/ActionButton";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { StatusBadge } from "@/src/components/ui/StatusBadge/StatusBadge";

export interface ValueProposition {
  title: string;
  description: string;
  icon?: IconComponent;
  /** An inline action after the description. */
  action?: {
    label: string;
    onClick: React.MouseEventHandler<HTMLButtonElement>;
  };
}

export interface ActionConfig {
  label: string;
  href?: string;
  onClick?: () => void;
  component?: React.ReactNode;
}

interface Step {
  title: string;
  description?: string;
  /** Info tooltip shown after the description. */
  descriptionInfo?: { label: string; text: string };
  badge?: React.ReactNode;
  content?: React.ReactNode;
}

export interface SplashScreenProps {
  title: string;
  description: string | React.ReactNode;
  waitingFor?: string;
  image?: {
    src: string;
    alt: string;
    width: number;
    height: number;
  };
  videoSrc?: string;
  steps?: Step[];
  valuePropositions?: ValueProposition[];
  primaryAction?: ActionConfig;
  secondaryAction?: ActionConfig;
  gettingStarted?: string | React.ReactNode;
  children?: React.ReactNode;
  /** Where to render the video. Defaults to "top" (after header, before content) */
  videoPosition?: "top" | "bottom";
}

function VideoPlayer({ videoSrc }: { videoSrc: string }) {
  const [hasError, setHasError] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  return (
    <div
      className={cn(
        "border-border my-6 w-full max-w-3xl overflow-hidden rounded-lg border",
        { hidden: !isLoaded || hasError },
      )}
    >
      <video
        src={videoSrc}
        controls
        muted
        loop
        playsInline
        controlsList="nodownload"
        className="w-full"
        onError={() => setHasError(true)}
        onLoadedData={(event) => {
          setIsLoaded(true);
          // Firefox rejects play() with NotSupportedError when the codec is
          // unavailable; hide the player. NotAllowedError is autoplay policy.
          // Other rejections rethrow so they stay visible to error reporting.
          return event.currentTarget.play().catch((error: unknown) => {
            if (error instanceof DOMException) {
              if (error.name === "NotSupportedError") {
                setHasError(true);
                return;
              }
              if (error.name === "NotAllowedError") return;
            }
            throw error;
          });
        }}
      />
    </div>
  );
}

export function SplashScreen({
  title,
  description,
  waitingFor,
  image,
  videoSrc,
  steps,
  valuePropositions = [],
  primaryAction,
  secondaryAction,
  gettingStarted,
  children,
  videoPosition = "top",
}: SplashScreenProps) {
  const mediaBlock = (
    <>
      {videoSrc && <VideoPlayer videoSrc={videoSrc} />}
      {!videoSrc && image && (
        <div className="my-6 w-full max-w-3xl">
          <Image
            src={image.src}
            alt={image.alt}
            width={image.width}
            height={image.height}
            className="rounded-md"
          />
        </div>
      )}
    </>
  );

  return (
    <div className="mx-auto flex max-w-4xl flex-col items-center p-8">
      <div className="mb-6 text-center">
        {waitingFor && (
          <div className="mb-3">
            <StatusBadge type="waiting" showText={false} size="lg">
              {waitingFor}
            </StatusBadge>
          </div>
        )}
        <h2 className="mb-2 text-2xl font-bold">{title}</h2>
        {/* text-base: without a size token this fell through to the 16px
            browser default — off the type scale. */}
        <div className="text-muted-foreground text-base">{description}</div>
      </div>

      <div className="mb-8 flex w-full flex-wrap justify-center gap-4">
        {primaryAction &&
          (primaryAction.component || (
            <ActionButton
              size="lg"
              onClick={primaryAction.onClick}
              href={primaryAction.href}
            >
              {primaryAction.label}
            </ActionButton>
          ))}
        {secondaryAction &&
          (secondaryAction.component || (
            <ActionButton
              variant="outline"
              size="lg"
              onClick={secondaryAction.onClick}
              href={secondaryAction.href}
            >
              {secondaryAction.label}
            </ActionButton>
          ))}
      </div>

      {gettingStarted && (
        <div className="w-full max-w-3xl">
          <Banner title="Getting started">{gettingStarted}</Banner>
        </div>
      )}

      {videoPosition === "top" && mediaBlock}

      {/* Numbered steps */}
      {steps && steps.length > 0 && (
        <div className="w-full max-w-4xl">
          {steps.map((step, index) => (
            <div key={index} className="flex gap-4">
              {/* Left: circle + connecting line */}
              <div className="flex flex-col items-center">
                <div className="bg-foreground text-background flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold">
                  {index + 1}
                </div>
                {index < steps.length - 1 && (
                  <div className="bg-border mt-1 w-px flex-1" />
                )}
              </div>
              {/* Right: title + content */}
              <div
                className={cn(
                  "min-w-0 flex-1 pt-1",
                  index < steps.length - 1 ? "pb-8" : "pb-0",
                )}
              >
                <div className="mb-2 flex items-center gap-3">
                  <h3 className="text-xl font-bold">{step.title}</h3>
                  {step.badge}
                </div>
                {step.description && (
                  <p className="text-muted-foreground text-sm">
                    {step.description}
                    {step.descriptionInfo && (
                      <>
                        {" "}
                        <span className="inline-flex align-middle">
                          <InfoHint
                            label={step.descriptionInfo.label}
                            content={step.descriptionInfo.text}
                          />
                        </span>
                      </>
                    )}
                  </p>
                )}
                {step.content && <div className="mt-3">{step.content}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {children && <div className="my-6 w-full max-w-3xl">{children}</div>}

      {valuePropositions.length > 0 && (
        <div className="my-6 grid w-full max-w-3xl grid-cols-1 gap-4 md:grid-cols-2">
          {valuePropositions.map((prop, index) => (
            <Banner key={index} icon={prop.icon} title={prop.title}>
              {prop.description}
              {prop.action && (
                <>
                  {" "}
                  <Button
                    type="button"
                    variant="text"
                    text={prop.action.label}
                    onClick={prop.action.onClick}
                  />
                </>
              )}
            </Banner>
          ))}
        </div>
      )}

      {videoPosition === "bottom" && mediaBlock}
    </div>
  );
}
