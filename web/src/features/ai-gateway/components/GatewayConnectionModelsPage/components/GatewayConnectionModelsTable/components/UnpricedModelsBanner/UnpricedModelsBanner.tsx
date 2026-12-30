import { Banner } from "@/src/components/design-system/Banner/Banner";

export type UnpricedModelsBannerProps = {
  unpricedCount: number;
};

/** Warning above the connection's models table when one or more enabled models have no price. */
export function UnpricedModelsBanner({
  unpricedCount,
}: UnpricedModelsBannerProps) {
  const title =
    unpricedCount === 1
      ? "1 enabled model has no price"
      : `${unpricedCount} enabled models have no price`;

  return (
    <Banner variant="warning" title={title}>
      Set prices on these models to enable cost tracking and budget enforcement.
      Requests to them are rejected when a budget applies.
    </Banner>
  );
}
