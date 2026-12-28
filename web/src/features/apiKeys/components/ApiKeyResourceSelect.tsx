import { Building2, Folder } from "@langfuse/icons";

import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { apiKeyResourceKey } from "@/src/features/apiKeys/fns/apiKeyResourceKey";
import {
  type ApiKeyResourceOption,
  type ApiKeyResourceOptions,
} from "@/src/features/apiKeys/fns/apiKeyResourceOptions";
import { type ApiKeyResource } from "@/src/features/apiKeys/fns/apiKeyRoleDisabledReason";

/** ApiKeyResourceSelect picks the organization or one project a service key is issued on. */
export function ApiKeyResourceSelect({
  id,
  options,
  value,
  onChange,
}: {
  id: string;
  options: ApiKeyResourceOptions;
  value: ApiKeyResource;
  onChange: (resource: ApiKeyResource) => void;
}) {
  const all = [options.organization, ...options.projects];

  return (
    <Select
      value={apiKeyResourceKey(value)}
      onValueChange={(key) => {
        const option = all.find((o) => apiKeyResourceKey(o.resource) === key);
        if (option) onChange(option.resource);
      }}
    >
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel className="text-muted-foreground pl-2 text-xs">
            Organization
          </SelectLabel>
          <ResourceItem option={options.organization} Icon={Building2} />
        </SelectGroup>
        {options.projects.length > 0 && (
          <ProjectGroup projects={options.projects} />
        )}
      </SelectContent>
    </Select>
  );
}

/** ProjectGroup lists the project options under a separator. */
function ProjectGroup({ projects }: { projects: ApiKeyResourceOption[] }) {
  return (
    <>
      <SelectSeparator />
      <SelectGroup>
        <SelectLabel className="text-muted-foreground pl-2 text-xs">
          Projects
        </SelectLabel>
        {projects.map((option) => (
          <ResourceItem
            key={apiKeyResourceKey(option.resource)}
            option={option}
            Icon={Folder}
          />
        ))}
      </SelectGroup>
    </>
  );
}

/** ResourceItem renders one resource option with its icon and disabled reason. */
function ResourceItem({
  option,
  Icon,
}: {
  option: ApiKeyResourceOption;
  Icon: typeof Folder;
}) {
  return (
    <SelectItem
      value={apiKeyResourceKey(option.resource)}
      disabled={option.disabledReason !== undefined}
      className="pl-2 [&>span:not([data-checkmark])]:flex-1 [&>span[data-checkmark]]:hidden"
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <Icon size="base" aria-hidden="true" />
        <span className="flex-1 truncate text-left" title={option.label}>
          {option.label}
        </span>
        {option.disabledReason !== undefined && (
          <span className="text-muted-foreground text-xs">
            {option.disabledReason}
          </span>
        )}
      </span>
    </SelectItem>
  );
}
