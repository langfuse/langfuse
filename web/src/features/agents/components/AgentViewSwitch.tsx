import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export type AgentViewSwitchProps = {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
};

/** A switch in the frame's header, with its label in front. */
export function AgentViewSwitch({
  label,
  value,
  options,
  onChange,
}: AgentViewSwitchProps) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-muted-foreground text-xs">{label}</span>
      <Tabs value={value} onValueChange={onChange}>
        <Tabs.List variant="inset" size="sm" aria-label={label}>
          {options.map((option) => (
            <Tabs.Trigger
              key={option.value}
              value={option.value}
              label={option.label}
            />
          ))}
        </Tabs.List>
      </Tabs>
    </div>
  );
}
