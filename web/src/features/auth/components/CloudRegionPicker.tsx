"use client";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/src/components/ui/select";
import type { CloudRegion } from "@/src/features/organizations/cloudRegions";

function CloudRegionLabel({ region }: { region: CloudRegion }) {
  return (
    <span className="flex items-center gap-2">
      <span
        className={
          region.name === "HIPAA"
            ? "translate-y-[-3px] text-xl leading-none"
            : "-translate-y-px text-xl leading-none"
        }
      >
        {region.flag}
      </span>
      <span>{region.name}</span>
    </span>
  );
}

function DataRegionsDialog() {
  return (
    <Dialog title="Data Regions" closeLabel="Close">
      <Dialog.Body>
        <div className="text-muted-foreground flex flex-col gap-2 text-sm">
          <p>Langfuse Cloud is available in four data regions:</p>
          <ul className="list-disc pl-5">
            <li>US: Oregon (AWS us-west-2)</li>
            <li>EU: Ireland (AWS eu-west-1)</li>
            <li>JP: Tokyo (AWS ap-northeast-1)</li>
            <li>
              HIPAA: Oregon (AWS us-west-2) - HIPAA-compliant region (available
              with Pro and Teams plans)
            </li>
          </ul>
          <p>
            Regions are strictly separated, and no data is shared across
            regions. Choosing a region close to you can help improve speed and
            comply with local data residency laws and privacy regulations.
          </p>
          <p>
            You can have accounts in multiple regions. Each region requires a
            separate subscription.
          </p>
          <p>
            Learn more about{" "}
            <a
              href="https://langfuse.com/security/data-regions"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link hover:text-link-hover underline"
            >
              data regions
            </a>{" "}
            and{" "}
            <a
              href="https://langfuse.com/docs/data-security-privacy"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link hover:text-link-hover underline"
            >
              data security & privacy
            </a>
            .
          </p>
        </div>
      </Dialog.Body>
    </Dialog>
  );
}

export function CloudRegionPicker({
  regions,
  selectedRegion,
  onValueChange,
  isSignUpPage,
}: {
  regions: CloudRegion[];
  selectedRegion?: CloudRegion;
  onValueChange: (value: CloudRegion["name"]) => void;
  isSignUpPage?: boolean;
}) {
  return (
    <div className="bg-card mt-8 -mb-10 rounded-lg px-6 py-6 text-sm shadow-sm sm:mx-auto sm:w-full sm:max-w-[480px] sm:px-10">
      <DialogController renderDialog={() => <DataRegionsDialog />}>
        {({ openDialogFrom }) => (
          <div className="flex w-full flex-col gap-2">
            <div>
              <span className="text-sm leading-none font-bold">
                Data Region
                <a
                  href="#"
                  className="text-link hover:text-link-hover ml-1 text-xs"
                  title="What is this?"
                  tabIndex={-1}
                  onClick={(event) => {
                    event.preventDefault();
                    openDialogFrom(event.currentTarget);
                  }}
                >
                  (what is this?)
                </a>
              </span>
              {isSignUpPage && selectedRegion?.name === "HIPAA" ? (
                <p className="text-muted-foreground text-xs">
                  Demo project is not available in the HIPAA data region.
                </p>
              ) : null}
            </div>
            <Select value={selectedRegion?.name} onValueChange={onValueChange}>
              <SelectTrigger
                className="w-full"
                disableValueLineClamp
                aria-label={
                  selectedRegion
                    ? `${selectedRegion.name} data region`
                    : undefined
                }
              >
                {selectedRegion ? (
                  <CloudRegionLabel region={selectedRegion} />
                ) : null}
              </SelectTrigger>
              <SelectContent>
                {regions.map((region) => (
                  <SelectItem key={region.name} value={region.name}>
                    <CloudRegionLabel region={region} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {selectedRegion?.name === "HIPAA" && (
              <div className="mt-2">
                <Banner
                  actions={[
                    {
                      text: "Learn more about HIPAA compliance",
                      href: "https://langfuse.com/security/hipaa",
                    },
                  ]}
                >
                  The Business Associate Agreement (BAA) is only effective on
                  the Cloud Pro and Teams plans.
                </Banner>
              </div>
            )}
          </div>
        )}
      </DialogController>
    </div>
  );
}
