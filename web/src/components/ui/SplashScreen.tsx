import React, { useState } from "react";
import { cn } from "@/src/utils/tailwind";
import { type IconComponent } from "@langfuse/icons";
import { ActionButton } from "@/src/components/ActionButton";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Stepper } from "@/src/components/design-system/Stepper/Stepper";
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
  videoSrc?: string;
  steps?: Step[];
  valuePropositions?: ValueProposition[];
  primaryAction?: ActionConfig;
  secondaryAction?: ActionConfig;
  children?: React.ReactNode;
}

function VideoPlayer({
  videoSrc,
  onFrameVisibilityChange,
}: {
  videoSrc: string;
  onFrameVisibilityChange?: (visible: boolean) => void;
}) {
  const [hasError, setHasError] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  const setFrameVisible = (visible: boolean) => {
    onFrameVisibilityChange?.(visible);
  };

  return (
    <div
      className={cn(
        "border-border w-full max-w-3xl overflow-hidden rounded-lg border",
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
        onError={() => {
          setHasError(true);
          setFrameVisible(false);
        }}
        onLoadedData={(event) => {
          setIsLoaded(true);
          // Firefox rejects play() with NotSupportedError when the codec is
          // unavailable; hide the player. NotAllowedError is autoplay policy.
          // Other rejections rethrow so they stay visible to error reporting.
          return event.currentTarget
            .play()
            .then(() => {
              setFrameVisible(true);
            })
            .catch((error: unknown) => {
              if (error instanceof DOMException) {
                if (error.name === "NotSupportedError") {
                  setHasError(true);
                  setFrameVisible(false);
                  return;
                }
                if (error.name === "NotAllowedError") {
                  setFrameVisible(true);
                  return;
                }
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
  videoSrc,
  steps,
  valuePropositions = [],
  primaryAction,
  secondaryAction,
  children,
}: SplashScreenProps) {
  const [videoFrameVisible, setVideoFrameVisible] = useState(false);

  return (
    <div className="flex w-full justify-center">
      <div className="flex w-full max-w-4xl flex-col items-center p-8">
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

        {videoSrc && (
          <div
            className={videoFrameVisible ? "my-6 w-full max-w-3xl" : "contents"}
          >
            <VideoPlayer
              videoSrc={videoSrc}
              onFrameVisibilityChange={setVideoFrameVisible}
            />
          </div>
        )}

        {steps && steps.length > 0 && (
          <div className="w-full max-w-4xl">
            {steps.map((step, index) => (
              <Stepper
                key={index}
                number={index + 1}
                title={step.title}
                headerEnd={step.badge}
                isCollapsible={false}
                headingLevel={3}
                size="md"
              >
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
                {step.content && <div className="mt-1">{step.content}</div>}
              </Stepper>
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
                    <InlineButton
                      text={prop.action.label}
                      onClick={prop.action.onClick}
                    />
                  </>
                )}
              </Banner>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
