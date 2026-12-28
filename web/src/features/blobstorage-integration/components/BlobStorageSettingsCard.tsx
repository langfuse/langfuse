import { type ReactNode } from "react";
import { Card } from "@/src/components/design-system/Card/Card";

export function BlobStorageSettingsCard({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <Card>
      <div className="border-b px-4 py-3">
        <h3 className="text-base font-bold">{title}</h3>
        {description ? (
          <p className="text-muted-foreground mt-1 text-sm">{description}</p>
        ) : null}
      </div>
      {children}
    </Card>
  );
}
