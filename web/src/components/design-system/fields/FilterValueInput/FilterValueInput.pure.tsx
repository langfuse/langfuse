import { type IconComponent } from "@langfuse/icons";
import { commitsImeComposition } from "@/src/utils/commitsImeComposition.pure";
import { InputControl } from "../internal/InputControl/InputControl.pure";

type FilterValueInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** Receives the value when Enter is pressed or the submit action is clicked. */
  onSubmit: (value: string) => void;
  /** A button inside the field that submits the value; disabled while it is empty. */
  submitAction?: { label: string; icon: IconComponent };
  placeholder: string;
  "aria-label"?: string;
};

/** A typed filter value, in the mono face of the search fields it sits beside. */
export function FilterValueInput({
  value,
  onChange,
  onSubmit,
  submitAction,
  placeholder,
  "aria-label": ariaLabel,
}: FilterValueInputProps) {
  return (
    <InputControl
      contentLayout="none"
      focusTarget="within"
      trailingAction={
        submitAction && {
          ...submitAction,
          appearance: "inline",
          disabled: value.length === 0,
          onClick: () => onSubmit(value),
        }
      }
    >
      <div className="flex min-w-0 items-center overflow-hidden">
        <input
          data-1p-ignore
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (commitsImeComposition(event.nativeEvent)) return;
            if (event.key === "Enter") {
              event.preventDefault();
              onSubmit(value);
            }
          }}
          className="placeholder:text-muted-foreground h-full min-w-0 flex-1 border-0 bg-transparent px-3 py-0 font-mono text-xs shadow-none outline-hidden focus:ring-0"
        />
      </div>
    </InputControl>
  );
}
