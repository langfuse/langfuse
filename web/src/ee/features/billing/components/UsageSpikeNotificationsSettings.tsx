import { useSession } from "next-auth/react";
import { Card } from "@/src/components/ui/card";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { api } from "@/src/utils/api";

interface UsageSpikeNotificationsSettingsProps {
  orgId: string;
  disabled: boolean;
}

export const UsageSpikeNotificationsSettings = ({
  orgId,
  disabled,
}: UsageSpikeNotificationsSettingsProps) => {
  const { update: updateSession } = useSession();

  const mutation =
    api.cloudBilling.setUsageSpikeNotificationsDisabled.useMutation({
      onSuccess: async () => {
        await updateSession();
      },
    });

  const isEnabled = !disabled;

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-bold">Usage spike notifications</h3>
          <p className="text-muted-foreground text-sm">
            Automatically email organization owners and admins when daily
            billable usage spikes significantly above your recent daily average.
          </p>
          {mutation.error ? (
            <p className="text-destructive text-sm">{mutation.error.message}</p>
          ) : null}
        </div>
        <Switch
          aria-label="Usage spike notifications"
          checked={isEnabled}
          disabled={mutation.isPending}
          onCheckedChange={(checked: boolean) => {
            mutation.mutate({
              orgId,
              disabled: !checked,
            });
          }}
        />
      </div>
    </Card>
  );
};
