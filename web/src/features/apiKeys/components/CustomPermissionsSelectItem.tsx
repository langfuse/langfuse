import { Plus } from "@langfuse/icons";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { SelectItem } from "@/src/components/ui/select";

/** CustomPermissionsSelectItem previews custom permissions as a disabled role option. */
export const CustomPermissionsSelectItem = () => (
  <SelectItem
    value="CUSTOM"
    disabled
    className="pl-2 [&>span[data-checkmark]]:hidden"
  >
    <div className="flex items-center gap-2">
      <Plus size="base" />
      <span className="font-bold">Custom permissions</span>
      <Badge text="Coming soon" size="sm" color="filled" />
    </div>
  </SelectItem>
);
