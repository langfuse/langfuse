import { Banner } from "@/src/components/design-system/Banner/Banner";

export type UnpricedModelsBannerProps = {
  unpricedCount: number;
  /** Switches the models list to the unpriced filter; omitted when already filtered. */
  onShowUnpriced?: () => void;
};

/** Warning above the connection's models table when one or more models have no price. */
export function UnpricedModelsBanner({
  unpricedCount,
  onShowUnpriced,
}: UnpricedModelsBannerProps) {
  const title =
    unpricedCount === 1
      ? "1 model has no price"
      : `${unpricedCount} models have no price`;

  return (
    <Banner
      variant="warning"
      title={title}
      actions={
        onShowUnpriced
          ? [{ text: "Show unpriced models", onClick: onShowUnpriced }]
          : undefined
      }
    >
      Set prices on these listed models to enable cost tracking and budget
      enforcement. Requests to enabled unpriced models are rejected when a
      budget applies.
    </Banner>
  );
}
