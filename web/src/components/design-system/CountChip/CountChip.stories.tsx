import { Button } from "@/src/components/ui/button";
import preview from "../../../../.storybook/preview";
import { CountChip } from "./CountChip";

const meta = preview.meta({
  component: CountChip,
});

export const Default = meta.story({
  args: {
    value: 3,
  },
});

export const FixedWidth = meta.story({
  args: {
    value: 3,
    width: "fixed",
  },
});

export const InButton = meta.story({
  render: () => (
    <div className="flex items-center gap-2">
      <Button variant="outline" className="gap-1.5">
        My Views
        <CountChip value={3} />
      </Button>
      <Button variant="ghost" className="gap-1">
        Columns
        <CountChip value="16/77" />
      </Button>
    </div>
  ),
});
