import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { type RouterOutputs } from "@/src/utils/api";

export function HaloTranscript({
  messages,
  error,
  onClose,
}: {
  messages:
    | RouterOutputs["inAppAgent"]["automations"]["transcript"]["messages"]
    | undefined;
  error: string | undefined;
  onClose: () => void;
}) {
  return (
    <section className="ph-no-capture rounded border p-4">
      <Button variant="outline" text="Close transcript" onClick={onClose} />
      <FormError announce message={error} />
      {messages?.map((message) => (
        <div key={message.id} className="mt-3 whitespace-pre-wrap">
          <strong className="capitalize">{message.role}: </strong>
          {"content" in message && typeof message.content === "string"
            ? message.content
            : ""}
        </div>
      ))}
    </section>
  );
}
