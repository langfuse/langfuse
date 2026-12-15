import { type IconComponent } from "@langfuse/icons";

import {
  Banner,
  type BannerAction,
} from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { Card } from "@/src/components/design-system/Card/Card";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { LinkClicks } from "@/src/features/plan-locks/components/LinkClicks/LinkClicks";

type UpgradePromptNextStep =
  /** Someone who can upgrade: a button that names the plan, e.g. "Upgrade to Core". */
  | { type: "link"; text: string; href: string }
  /** Someone who can't: a line saying who can, and to which plan. */
  | { type: "note"; text: string };

type UpgradePromptProps = {
  /** banner: under a page's or section's own heading, with the banner's own icon. section: a card among other content, with the feature's icon. */
  size: "section" | "banner";
  icon: IconComponent;
  /** What the user gets, e.g. "Export traces to your own bucket". */
  title: string;
  /** One line on why it matters. */
  description: string;
  nextStep: UpgradePromptNextStep;
  learnMore?: { text: string; href: string };
  /** Reports a click on the next step's button to analytics. */
  onNextStepClick?: () => void;
  /** Reports a click on the docs link to analytics. */
  onLearnMoreClick?: () => void;
};

/** A feature the plan doesn't include: what it gives, and the way forward, which names the plan. */
export function UpgradePrompt({
  size,
  icon: Icon,
  title,
  description,
  nextStep,
  learnMore,
  onNextStepClick,
  onLearnMoreClick,
}: UpgradePromptProps) {
  if (size === "banner") {
    const actions: BannerAction[] = [
      ...(nextStep.type === "link"
        ? [{ text: nextStep.text, href: nextStep.href }]
        : []),
      ...(learnMore ? [{ text: learnMore.text, href: learnMore.href }] : []),
    ];
    const hasNextStepLink = nextStep.type === "link";
    return (
      <LinkClicks
        onLinkClick={(index) =>
          hasNextStepLink && index === 0
            ? onNextStepClick?.()
            : onLearnMoreClick?.()
        }
      >
        {/* The banner keeps its own icon, as every design-system banner does; the feature's icon is for the card. */}
        <Banner title={title} actions={actions}>
          <p>{description}</p>
          {nextStep.type === "note" ? <p>{nextStep.text}</p> : null}
        </Banner>
      </LinkClicks>
    );
  }
  return (
    <Card>
      <div className="flex gap-3 p-4">
        {/* The icon box is one title line tall, so the icon sits on the title's line. */}
        <span className="flex h-5 shrink-0 items-center justify-center">
          <Icon size="lg" color="muted" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <p className="text-foreground text-sm font-bold">{title}</p>
          <p className="text-muted-foreground text-sm">{description}</p>
          <div className="mt-3 flex flex-wrap items-center justify-start gap-x-4 gap-y-2 text-sm">
            {nextStep.type === "link" ? (
              <Button
                text={nextStep.text}
                href={nextStep.href}
                size="sm"
                variant="primary"
                onAnalyticsEvent={onNextStepClick}
              />
            ) : (
              <p className="text-foreground text-sm">{nextStep.text}</p>
            )}
            {learnMore && (
              <LinkClicks onLinkClick={() => onLearnMoreClick?.()}>
                <InlineButton text={learnMore.text} href={learnMore.href} />
              </LinkClicks>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
