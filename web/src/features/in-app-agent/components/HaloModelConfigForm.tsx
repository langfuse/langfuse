import { useId, useMemo, useState } from "react";
import { CircleCheck } from "@langfuse/icons";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import Header from "@/src/components/layouts/header";
import { Button } from "@/src/components/ui/button";
import { Card } from "@/src/components/ui/card";
import { Input } from "@/src/components/ui/input";
import { Label } from "@/src/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";

export type HaloConnectionOption = {
  id: string;
  provider: string;
  adapter: string;
  displaySecretKey: string;
  customModels: string[];
  withDefaultModels: boolean;
  scope: "organization" | "project";
};

export function HaloModelConfigForm({
  title,
  description,
  emptyConnectionsHint,
  scopeHint,
  canEdit,
  connections,
  initialConnectionId,
  initialModel,
  initialSmallModel,
  hasSavedConfig,
  clearLabel,
  blockedBanner,
  statusSummary,
  isTesting,
  isSaving,
  isClearing,
  onTest,
  onSave,
  onClear,
}: {
  title: string;
  description: string;
  emptyConnectionsHint: string;
  scopeHint: string;
  canEdit: boolean;
  connections: HaloConnectionOption[];
  initialConnectionId: string;
  initialModel: string;
  initialSmallModel: string;
  hasSavedConfig: boolean;
  clearLabel: string;
  blockedBanner?: { title: string; message: string } | null;
  statusSummary: React.ReactNode;
  isTesting: boolean;
  isSaving: boolean;
  isClearing: boolean;
  onTest: (input: {
    llmApiKeyId: string;
    model: string;
    smallModel: string | null;
  }) => Promise<void>;
  onSave: (input: {
    llmApiKeyId: string;
    model: string;
    smallModel: string | null;
  }) => Promise<void>;
  onClear: () => Promise<void>;
}) {
  const modelListId = useId();
  const [selectedConnectionId, setSelectedConnectionId] =
    useState(initialConnectionId);
  const [model, setModel] = useState(initialModel);
  const [smallModel, setSmallModel] = useState(initialSmallModel);
  const [testPassed, setTestPassed] = useState(false);

  const selectedConnection = useMemo(
    () => connections.find((c) => c.id === selectedConnectionId) ?? null,
    [connections, selectedConnectionId],
  );

  const canSubmit =
    canEdit && Boolean(selectedConnectionId) && model.trim().length > 0;
  const isBusy = isTesting || isSaving || isClearing;

  const currentPayload = () => ({
    llmApiKeyId: selectedConnectionId,
    model: model.trim(),
    smallModel: smallModel.trim().length > 0 ? smallModel.trim() : null,
  });

  return (
    <div className="flex flex-col gap-3">
      <Header title={title} />
      <Card className="p-4">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <p className="text-muted-foreground text-sm">{description}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
              {statusSummary}
            </div>
          </div>

          {blockedBanner ? (
            <Banner variant="error" title={blockedBanner.title}>
              {blockedBanner.message}
            </Banner>
          ) : null}

          {canEdit && connections.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {emptyConnectionsHint}
            </p>
          ) : null}

          {canEdit && connections.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${modelListId}-connection`}>
                  LLM connection
                </Label>
                <Select
                  value={selectedConnectionId}
                  onValueChange={(value) => {
                    setSelectedConnectionId(value);
                    setTestPassed(false);
                  }}
                  disabled={isBusy}
                >
                  <SelectTrigger id={`${modelListId}-connection`}>
                    <SelectValue placeholder="Select an LLM connection" />
                  </SelectTrigger>
                  <SelectContent>
                    {connections.map((connection) => (
                      <SelectItem key={connection.id} value={connection.id}>
                        <span className="flex items-center gap-2">
                          <span>{connection.provider}</span>
                          <span className="text-muted-foreground text-xs">
                            ({connection.adapter},{" "}
                            {connection.scope === "project"
                              ? "project"
                              : "organization"}
                            )
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">{scopeHint}</p>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${modelListId}-model`}>Model</Label>
                <Input
                  id={`${modelListId}-model`}
                  list={modelListId}
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setTestPassed(false);
                  }}
                  placeholder="e.g. claude-sonnet-4-5 or gpt-5"
                  disabled={isBusy}
                />
                {selectedConnection &&
                selectedConnection.customModels.length > 0 ? (
                  <datalist id={modelListId}>
                    {selectedConnection.customModels.map((candidate) => (
                      <option key={candidate} value={candidate} />
                    ))}
                  </datalist>
                ) : null}
                <p className="text-muted-foreground text-xs">
                  Primary model used for Halo chat and automations.
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${modelListId}-small-model`}>
                  Small model (optional)
                </Label>
                <Input
                  id={`${modelListId}-small-model`}
                  list={modelListId}
                  value={smallModel}
                  onChange={(e) => {
                    setSmallModel(e.target.value);
                    setTestPassed(false);
                  }}
                  placeholder="Defaults to primary model"
                  disabled={isBusy}
                />
                <p className="text-muted-foreground text-xs">
                  Used for conversation title generation.
                </p>
              </div>
            </div>
          ) : null}

          {canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              {connections.length > 0 ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!canSubmit || isBusy}
                    loading={isTesting}
                    onClick={() => {
                      setTestPassed(false);
                      onTest(currentPayload())
                        .then(() => {
                          setTestPassed(true);
                        })
                        .catch(() => undefined);
                    }}
                  >
                    Test connection
                  </Button>
                  <Button
                    type="button"
                    disabled={!canSubmit || isBusy}
                    loading={isSaving}
                    onClick={() => {
                      onSave(currentPayload()).catch(() => undefined);
                    }}
                  >
                    Test & save
                  </Button>
                </>
              ) : null}

              {hasSavedConfig ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={isBusy}
                  loading={isClearing}
                  onClick={() => {
                    onClear().catch(() => undefined);
                  }}
                >
                  {clearLabel}
                </Button>
              ) : null}

              {testPassed ? (
                <span className="text-muted-foreground inline-flex items-center gap-1 text-xs">
                  <span className="text-dark-green inline-flex">
                    <CircleCheck size="sm" color="inherit" />
                  </span>
                  Connection test succeeded
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </Card>
    </div>
  );
}
