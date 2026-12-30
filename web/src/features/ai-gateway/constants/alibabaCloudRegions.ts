import type { RegionGroup } from "@/src/features/ai-gateway/types/regionGroup";

// Model Studio regions and legacy DashScope domains:
// https://www.alibabacloud.com/help/en/model-studio/base-url
// https://www.alibabacloud.com/help/en/model-studio/regions
export const ALIBABA_CLOUD_REGIONS = [
  "ap-southeast-1",
  "us-east-1",
  "eu-central-1",
  "ap-northeast-1",
  "cn-hongkong",
  "cn-beijing",
] as const;

export type AlibabaCloudRegion = (typeof ALIBABA_CLOUD_REGIONS)[number];

export const ALIBABA_CLOUD_DEFAULT_REGION: AlibabaCloudRegion =
  "ap-southeast-1";

// Kept in sync with the gateway's `is_workspace_id` check in `alibaba_cloud.rs`:
// the workspace ID becomes a DNS label of `{workspaceId}.{region}.maas.aliyuncs.com`.
export const ALIBABA_CLOUD_WORKSPACE_ID_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export const ALIBABA_CLOUD_LEGACY_HOSTS: Partial<
  Record<AlibabaCloudRegion, string>
> = {
  "ap-southeast-1": "dashscope-intl.aliyuncs.com",
  "us-east-1": "dashscope-us.aliyuncs.com",
  "cn-hongkong": "cn-hongkong.dashscope.aliyuncs.com",
  "cn-beijing": "dashscope.aliyuncs.com",
};

export const alibabaCloudRegionGroups: RegionGroup[] = [
  {
    label: "Asia Pacific",
    regions: [
      { value: "ap-southeast-1", label: "Singapore" },
      { value: "ap-northeast-1", label: "Japan (Tokyo)" },
      { value: "cn-hongkong", label: "China (Hong Kong)" },
      { value: "cn-beijing", label: "China (Beijing)" },
    ],
  },
  {
    label: "Americas",
    regions: [{ value: "us-east-1", label: "US (Virginia)" }],
  },
  {
    label: "Europe",
    regions: [{ value: "eu-central-1", label: "Germany (Frankfurt)" }],
  },
];
