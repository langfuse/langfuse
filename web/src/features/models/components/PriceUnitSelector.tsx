import { ChevronDownIcon } from "@langfuse/icons";

import { Button } from "@/src/components/ui/button";
import { PopoverController } from "@/src/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { PriceUnit } from "@/src/features/models/validation";
import { usePriceUnitMultiplier } from "@/src/features/models/hooks/usePriceUnitMultiplier";

export const PriceUnitSelector = () => {
  const { priceUnit, setPriceUnit } = usePriceUnitMultiplier();

  return (
    <PopoverController
      align="center"
      contentClassName="w-[200px] p-0"
      disabled={false}
      modal={false}
      renderContent={() => (
        <Select
          value={priceUnit}
          onValueChange={(value: PriceUnit) => setPriceUnit(value)}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Select unit" />
          </SelectTrigger>
          <SelectContent>
            {Object.values(PriceUnit).map((unit) => (
              <SelectItem key={unit} value={unit}>
                {unit}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    >
      {({ Trigger }) => (
        <Trigger asChild>
          <Button size="icon" variant="ghost">
            <ChevronDownIcon size="base" color="default" />
          </Button>
        </Trigger>
      )}
    </PopoverController>
  );
};
