//! Alibaba Cloud Model Studio URL checks, kept apart from the single-origin providers.
use super::ApiFormat;

const LEGACY_DASHSCOPE_HOSTS: [&str; 4] = [
    "dashscope-intl.aliyuncs.com",
    "dashscope-us.aliyuncs.com",
    "cn-hongkong.dashscope.aliyuncs.com",
    "dashscope.aliyuncs.com",
];

const MODEL_STUDIO_REGIONS: [&str; 6] = [
    "ap-southeast-1",
    "us-east-1",
    "eu-central-1",
    "ap-northeast-1",
    "cn-hongkong",
    "cn-beijing",
];

/// `OpenAI` formats go to `/compatible-mode/v1` and Anthropic Messages to
/// `/apps/anthropic/v1`, on either a legacy `DashScope` host or a workspace-dedicated
/// `{workspace_id}.{region}.maas.aliyuncs.com` host.
pub(super) fn allows_base_url(api_format: ApiFormat, base_url: &str) -> bool {
    let path = match api_format {
        ApiFormat::OpenAiResponses
        | ApiFormat::OpenAiChatCompletions
        | ApiFormat::OpenAiEmbeddings => "/compatible-mode/v1",
        ApiFormat::AnthropicMessages => "/apps/anthropic/v1",
        ApiFormat::OpenAiDecisions => return false,
    };
    let Some(host) = base_url
        .strip_prefix("https://")
        .and_then(|rest| rest.strip_suffix(path))
    else {
        return false;
    };
    is_allowed_host(host)
}

fn is_allowed_host(host: &str) -> bool {
    if LEGACY_DASHSCOPE_HOSTS.contains(&host) {
        return true;
    }
    let Some(rest) = host.strip_suffix(".maas.aliyuncs.com") else {
        return false;
    };
    let Some((workspace_id, region)) = rest.split_once('.') else {
        return false;
    };
    MODEL_STUDIO_REGIONS.contains(&region) && is_workspace_id(workspace_id)
}

/// Workspace IDs form a single DNS label (`1..=63` lowercase ASCII letters, digits,
/// or hyphens, never starting or ending with a hyphen); Web validates the same shape.
fn is_workspace_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    (1..=63).contains(&bytes.len())
        && bytes.first().is_some_and(|&byte| byte != b'-')
        && bytes.last().is_some_and(|&byte| byte != b'-')
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'-')
}
