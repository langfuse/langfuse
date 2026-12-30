import { Check } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";

/** "First trace received", beside the table's title once a first trace arrives after the setup. */
export function FirstTraceBadge() {
  return (
    <span role="status">
      <Badge text="First trace received" color="success" leadingIcon={Check} />
    </span>
  );
}
