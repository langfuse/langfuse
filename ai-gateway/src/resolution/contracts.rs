use super::{ResolutionError, alibaba_cloud, bedrock, valid_token, vertex};
use crate::aws_sigv4::{AwsSigV4Auth, AwsSigV4Credentials};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use secrecy::{ExposeSecret, SecretString};
use serde::{
    Deserialize, Deserializer, Serialize,
    de::{DeserializeOwned, IntoDeserializer},
};
use std::{collections::BTreeMap, fmt};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum ApiFormat {
    #[serde(rename = "openai.responses")]
    OpenAiResponses,
    #[serde(rename = "openai.chat-completions")]
    OpenAiChatCompletions,
    #[serde(rename = "openai.decisions")]
    OpenAiDecisions,
    #[serde(rename = "openai.embeddings")]
    OpenAiEmbeddings,
    #[serde(rename = "anthropic.messages")]
    AnthropicMessages,
}

impl ApiFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenAiResponses => "openai.responses",
            Self::OpenAiChatCompletions => "openai.chat-completions",
            Self::OpenAiDecisions => "openai.decisions",
            Self::OpenAiEmbeddings => "openai.embeddings",
            Self::AnthropicMessages => "anthropic.messages",
        }
    }

    pub fn provider(self) -> Provider {
        match self {
            Self::OpenAiResponses
            | Self::OpenAiChatCompletions
            | Self::OpenAiDecisions
            | Self::OpenAiEmbeddings => Provider::OpenAi,
            Self::AnthropicMessages => Provider::Anthropic,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    OpenAi,
    Anthropic,
    Azure,
    Bedrock,
    OpenRouter,
    Xai,
    Vercel,
    #[serde(rename = "google_ai_studio")]
    GoogleAiStudio,
    Vertex,
    #[serde(rename = "alibaba_cloud")]
    AlibabaCloud,
}

impl Provider {
    /// The stable lowercase provider type, as Web sends it.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::Anthropic => "anthropic",
            Self::Azure => "azure",
            Self::Bedrock => "bedrock",
            Self::OpenRouter => "openrouter",
            Self::Xai => "xai",
            Self::Vercel => "vercel",
            Self::GoogleAiStudio => "google_ai_studio",
            Self::Vertex => "vertex",
            Self::AlibabaCloud => "alibaba_cloud",
        }
    }

    /// Vercel serves every API format. `OpenRouter`, Azure and Alibaba Cloud serve
    /// every format but Decisions, each under its own path, and Bedrock neither
    /// Decisions nor Embeddings. xAI serves only the `OpenAI` Responses and Chat
    /// Completions formats, Google AI Studio only Chat Completions and Embeddings,
    /// and Vertex AI only its OpenAI-compatible Chat Completions endpoint.
    pub(crate) fn supports(self, api_format: ApiFormat) -> bool {
        match self {
            Self::OpenAi | Self::Anthropic => api_format.provider() == self,
            Self::OpenRouter | Self::Azure | Self::AlibabaCloud => {
                api_format != ApiFormat::OpenAiDecisions
            }
            Self::Xai => matches!(
                api_format,
                ApiFormat::OpenAiResponses | ApiFormat::OpenAiChatCompletions
            ),
            Self::Bedrock => !matches!(
                api_format,
                ApiFormat::OpenAiDecisions | ApiFormat::OpenAiEmbeddings
            ),
            Self::Vercel => true,
            Self::GoogleAiStudio => matches!(
                api_format,
                ApiFormat::OpenAiChatCompletions | ApiFormat::OpenAiEmbeddings
            ),
            Self::Vertex => api_format == ApiFormat::OpenAiChatCompletions,
        }
    }

    /// The credential scheme follows the API format, so Bedrock takes both.
    /// Azure takes a Bearer key/token on `OpenAI` formats and either `x-api-key`
    /// (API key) or `Bearer` (Microsoft Entra ID) on Anthropic Messages.
    /// Bedrock also accepts AWS `SigV4` credentials on every format it supports.
    /// `OpenRouter` and Vercel take a Bearer key on every format, including Anthropic Messages,
    /// and Vertex AI a Google OAuth access token.
    fn accepts(self, api_format: ApiFormat, credential: ProviderCredential<'_>) -> bool {
        if matches!(credential, ProviderCredential::AwsSigV4(_)) {
            return self == Self::Bedrock;
        }
        if matches!(self, Self::OpenRouter | Self::Vercel | Self::Vertex) {
            return matches!(credential, ProviderCredential::Bearer(_));
        }
        if self == Self::Azure && matches!(credential, ProviderCredential::Bearer(_)) {
            return true;
        }
        matches!(
            (api_format.provider(), credential),
            (Self::OpenAi, ProviderCredential::Bearer(_))
                | (Self::Anthropic, ProviderCredential::XApiKey(_))
        )
    }

    // OpenAI and Anthropic connections may point at a compatible proxy, OpenRouter
    // connections at another OpenRouter endpoint such as its EU one, and Azure at
    // the customer's resource, which Web validated on save; the transport's
    // outbound policy still decides whether the destination is reachable. Azure
    // serves each format family under its own path. Bedrock and Vertex AI only
    // ever target their regional endpoints, and xAI, Vercel and Google AI Studio
    // their single hosted API.
    pub(crate) fn allows_base_url(self, api_format: ApiFormat, base_url: &str) -> bool {
        match self {
            Self::OpenAi | Self::Anthropic | Self::OpenRouter => valid_custom_base_url(base_url),
            Self::Azure => {
                let path = match api_format {
                    ApiFormat::AnthropicMessages => AZURE_ANTHROPIC_PATH,
                    ApiFormat::OpenAiResponses
                    | ApiFormat::OpenAiChatCompletions
                    | ApiFormat::OpenAiDecisions
                    | ApiFormat::OpenAiEmbeddings => AZURE_OPENAI_PATH,
                };
                valid_custom_base_url(base_url) && base_url.ends_with(path)
            }
            Self::Bedrock => bedrock::allows_runtime_base_url(api_format, base_url),
            Self::Xai => base_url == XAI_BASE_URL,
            Self::Vercel => base_url == VERCEL_BASE_URL,
            Self::GoogleAiStudio => base_url == GOOGLE_AI_STUDIO_BASE_URL,
            Self::Vertex => vertex::allows_openai_compatible_base_url(base_url),
            Self::AlibabaCloud => alibaba_cloud::allows_base_url(api_format, base_url),
        }
    }

    /// Bedrock's, Vertex AI's and Alibaba Cloud's regional hosts and the official origins
    /// are fixed, so only a user-entered base URL goes through the outbound policy.
    pub(crate) fn has_custom_base_url(self, base_url: &str) -> bool {
        let official = match self {
            Self::OpenAi => OPENAI_BASE_URL,
            Self::Anthropic => ANTHROPIC_BASE_URL,
            Self::OpenRouter => OPENROUTER_BASE_URL,
            Self::Xai => XAI_BASE_URL,
            Self::Vercel => VERCEL_BASE_URL,
            Self::GoogleAiStudio => GOOGLE_AI_STUDIO_BASE_URL,
            Self::Azure => return true,
            Self::Bedrock | Self::Vertex | Self::AlibabaCloud => return false,
        };
        base_url.trim_end_matches('/') != official
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IngestionMode {
    /// Route only; nothing is delivered to Langfuse.
    None,
    Usage,
    Full,
}

impl IngestionMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Usage => "usage",
            Self::Full => "full",
        }
    }
}

#[derive(Clone, Deserialize)]
#[serde(untagged)]
pub enum MetadataValue {
    String(String),
    Number(serde_json::Number),
    Bool(bool),
}

/// A borrowed, exposed view of the stored provider secret, for building the
/// upstream header. It deliberately implements neither `Debug` nor `Display`.
#[derive(Clone, Copy)]
pub enum ProviderCredential<'a> {
    /// `Authorization: Bearer <token>`
    Bearer(&'a str),
    /// `x-api-key: <key>`
    XApiKey(&'a str),
    /// AWS `SigV4` credentials for Amazon Bedrock.
    AwsSigV4(AwsSigV4Credentials<'a>),
}

#[derive(Deserialize)]
enum BearerType {
    Bearer,
}

#[derive(Deserialize)]
enum XApiKeyType {
    #[serde(rename = "x-api-key")]
    XApiKey,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BearerAuth {
    #[serde(rename = "type", deserialize_with = "string_enum")]
    _token_type: BearerType,
    token: SecretString,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct XApiKeyAuth {
    #[serde(rename = "type", deserialize_with = "string_enum")]
    _kind: XApiKeyType,
    #[serde(rename = "header", deserialize_with = "string_enum")]
    _header: XApiKeyType,
    value: SecretString,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Auth {
    Bearer(BearerAuth),
    XApiKey(XApiKeyAuth),
    AwsSigV4(AwsSigV4Auth),
}

impl Auth {
    fn credential(&self) -> ProviderCredential<'_> {
        match self {
            Self::Bearer(auth) => ProviderCredential::Bearer(auth.token.expose_secret()),
            Self::XApiKey(auth) => ProviderCredential::XApiKey(auth.value.expose_secret()),
            Self::AwsSigV4(auth) => ProviderCredential::AwsSigV4(auth.credentials()),
        }
    }
}

#[derive(Deserialize)]
pub struct ProviderConnection {
    id: String,
    // Optional so the gateway keeps resolving against a Web that predates it.
    #[serde(default)]
    name: Option<String>,
    #[serde(deserialize_with = "string_enum")]
    provider: Provider,
    provider_model: String,
    #[serde(deserialize_with = "string_enum")]
    api_format: ApiFormat,
    base_url: String,
    auth: Auth,
    /// Sent with every provider request, after the caller's headers.
    #[serde(default)]
    extra_headers: BTreeMap<String, SecretString>,
}

impl ProviderConnection {
    pub fn id(&self) -> &str {
        &self.id
    }
    /// The user-chosen display name. Never send it to callers; it is for operators.
    pub fn name(&self) -> Option<&str> {
        non_blank(self.name.as_deref())
    }
    pub fn provider(&self) -> Provider {
        self.provider
    }
    pub fn provider_model(&self) -> &str {
        &self.provider_model
    }
    pub fn api_format(&self) -> ApiFormat {
        self.api_format
    }
    pub fn base_url(&self) -> &str {
        &self.base_url
    }
    /// Bedrock's and Vertex AI's regional hosts and the official origins are fixed, so only a
    /// user-entered base URL goes through the outbound policy.
    pub fn has_custom_base_url(&self) -> bool {
        self.provider.has_custom_base_url(&self.base_url)
    }
    pub fn credential(&self) -> ProviderCredential<'_> {
        self.auth.credential()
    }
    pub fn extra_headers(&self) -> impl Iterator<Item = (&str, &str)> {
        self.extra_headers
            .iter()
            .map(|(name, value)| (name.as_str(), value.expose_secret()))
    }
}

/// Headers that carry the credential or shape the HTTP exchange; a connection's
/// extra headers must not override them.
const RESERVED_EXTRA_HEADERS: &[&str] = &[
    "accept-encoding",
    "authorization",
    "connection",
    "content-length",
    "host",
    "keep-alive",
    "proxy-authorization",
    "proxy-connection",
    "te", // codespell:ignore
    "trailer",
    "transfer-encoding",
    "upgrade",
    "x-api-key",
];

/// Additional headers (beyond `RESERVED_EXTRA_HEADERS`) that virtual-model
/// header overrides (`set`/`remove`) and caller forwarding (`forward`) must
/// never touch: provider credentials, body framing, cookies, and cloud metadata.
const VIRTUAL_MODEL_EXTRA_FORBIDDEN_HEADERS: &[&str] = &[
    "api-key",
    "content-encoding",
    "content-type",
    "cookie",
    "forwarded",
    "metadata",
    "metadata-flavor",
    "set-cookie",
    "x-goog-api-key",
];

const FORBIDDEN_VIRTUAL_MODEL_HEADER_PREFIXES: &[&str] = &[
    "proxy-",
    "x-amz-",
    "x-aws-ec2-metadata-",
    "x-forwarded-",
    "langfuse-",
    "x-langfuse-",
];

const RESERVED_PARAM_KEYS: &[&str] = &["model", "stream"];
const MAX_TARGET_PARAMS: usize = 32;
const MAX_TARGET_PARAM_KEY_BYTES: usize = 128;
const MAX_TARGET_PARAM_JSON_BYTES: usize = 16 * 1024;
const MAX_TARGET_DROP_PARAMS: usize = 32;
const MAX_TARGET_DROP_PARAM_BYTES: usize = 128;
const MIN_TARGET_TIMEOUT_MS: u64 = 1_000;
const MAX_TARGET_TIMEOUT_MS: u64 = (crate::config::DEFAULT_MAX_EXECUTION_SECONDS as u64) * 1_000;
const MAX_TARGET_TTFT_TIMEOUT_MS: u64 =
    (crate::config::DEFAULT_STALL_TIMEOUT_SECONDS as u64) * 1_000;
const MAX_TARGET_RETRIES: u8 = 3;
const MAX_FALLBACK_STATUS_CODES: usize = 20;
const MAX_TARGET_HEADERS: usize = 20;
const MAX_TARGET_HEADER_NAME_BYTES: usize = 128;
const MAX_TARGET_HEADER_VALUE_BYTES: usize = 4_096;

pub(crate) fn valid_extra_header(name: &str, value: &str) -> bool {
    axum::http::HeaderName::from_bytes(name.as_bytes()).is_ok_and(|name| {
        !RESERVED_EXTRA_HEADERS.contains(&name.as_str()) && !name.as_str().starts_with("proxy-")
    }) && axum::http::HeaderValue::from_str(value).is_ok()
}

pub(crate) fn valid_virtual_model_header_name(name: &str) -> bool {
    if name.is_empty() || name.len() > MAX_TARGET_HEADER_NAME_BYTES {
        return false;
    }
    axum::http::HeaderName::from_bytes(name.as_bytes()).is_ok_and(|parsed| {
        let lower = parsed.as_str();
        !RESERVED_EXTRA_HEADERS.contains(&lower)
            && !VIRTUAL_MODEL_EXTRA_FORBIDDEN_HEADERS.contains(&lower)
            && !FORBIDDEN_VIRTUAL_MODEL_HEADER_PREFIXES
                .iter()
                .any(|prefix| lower.starts_with(prefix))
    })
}

fn valid_virtual_model_header_value(value: &str) -> bool {
    value.len() <= MAX_TARGET_HEADER_VALUE_BYTES
        && value
            .bytes()
            .all(|byte| byte == b'\t' || (0x20..=0x7e).contains(&byte))
        && axum::http::HeaderValue::from_str(value).is_ok()
}

const OPENAI_BASE_URL: &str = "https://api.openai.com/v1";
const ANTHROPIC_BASE_URL: &str = "https://api.anthropic.com/v1";
const OPENROUTER_BASE_URL: &str = "https://openrouter.ai/api/v1";
const XAI_BASE_URL: &str = "https://api.x.ai/v1";
const VERCEL_BASE_URL: &str = "https://ai-gateway.vercel.sh/v1";
const GOOGLE_AI_STUDIO_BASE_URL: &str = "https://generativelanguage.googleapis.com/v1beta/openai";
const AZURE_OPENAI_PATH: &str = "/openai/v1";
const AZURE_ANTHROPIC_PATH: &str = "/anthropic/v1";

fn valid_custom_base_url(base_url: &str) -> bool {
    url::Url::parse(base_url).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
    })
}

/// A Langfuse organization ID, typed apart from [`ProjectId`] so the tenant pair
/// cannot be swapped.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize)]
#[serde(transparent)]
pub struct OrganizationId(String);

impl OrganizationId {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// A Langfuse project ID; telemetry batches and ingestion grants are per project.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize)]
#[serde(transparent)]
pub struct ProjectId(String);

impl ProjectId {
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[cfg(test)]
impl From<&str> for ProjectId {
    fn from(id: &str) -> Self {
        Self(id.to_owned())
    }
}

#[derive(Deserialize)]
pub struct UserGroup {
    id: String,
    name: String,
}

impl UserGroup {
    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn name(&self) -> &str {
        &self.name
    }
}

#[derive(Deserialize)]
pub struct RequestAttribution {
    organization_id: OrganizationId,
    /// Absent only in [`IngestionMode::None`], which needs no ingestion project.
    project_id: Option<ProjectId>,
    key_id: String,
    /// The user the key is bound to, which is the key's owner. Absent for keys
    /// created before keys were bound to users, and from Web versions that
    /// predate the field.
    #[serde(default)]
    user_id: Option<String>,
    #[serde(default)]
    key_name: Option<String>,
    #[serde(default)]
    user_name: Option<String>,
    #[serde(default)]
    user_email: Option<String>,
    /// Organization groups the key's owner belongs to. Empty for service keys,
    /// orgs without groups, and Web versions that predate the field.
    #[serde(default)]
    user_groups: Vec<UserGroup>,
    key_metadata: BTreeMap<String, MetadataValue>,
    provider_connection_id: String,
}

impl RequestAttribution {
    pub fn organization_id(&self) -> &OrganizationId {
        &self.organization_id
    }
    pub fn project_id(&self) -> Option<&ProjectId> {
        self.project_id.as_ref()
    }
    pub fn key_id(&self) -> &str {
        &self.key_id
    }
    pub fn user_id(&self) -> Option<&str> {
        self.user_id.as_deref()
    }
    pub fn key_name(&self) -> Option<&str> {
        non_blank(self.key_name.as_deref())
    }
    pub fn user_name(&self) -> Option<&str> {
        non_blank(self.user_name.as_deref())
    }
    pub fn user_email(&self) -> Option<&str> {
        non_blank(self.user_email.as_deref())
    }
    pub fn user_groups(&self) -> &[UserGroup] {
        &self.user_groups
    }
    pub fn key_metadata(&self) -> &BTreeMap<String, MetadataValue> {
        &self.key_metadata
    }
    pub fn provider_connection_id(&self) -> &str {
        &self.provider_connection_id
    }
}

#[derive(Deserialize)]
pub struct IngestionGrant {
    access_token: SecretString,
    #[serde(rename = "token_type", deserialize_with = "string_enum")]
    _token_type: BearerType,
    expires_at: u64,
}

impl IngestionGrant {
    pub fn access_token(&self) -> &SecretString {
        &self.access_token
    }
    pub fn expires_at(&self) -> u64 {
        self.expires_at
    }
}

#[derive(Deserialize)]
struct WireResolutionResponse {
    version: u8,
    /// Present on version 1 responses (older Web pods or v1 clients).
    #[serde(default)]
    connection: Option<ProviderConnection>,
    attribution: RequestAttribution,
    #[serde(deserialize_with = "string_enum")]
    ingestion_mode: IngestionMode,
    /// Absent only in [`IngestionMode::None`]; nothing is delivered without it.
    ingestion: Option<IngestionGrant>,
    /// Empty when the key has no limits or its spend is not recorded.
    #[serde(default)]
    spend_limits: Vec<SpendLimit>,
    /// Present on version 1 responses; absent when the key has no limits or the
    /// model has no prices.
    #[serde(default)]
    pricing: Option<ModelPricing>,
    /// Checked on requests in every ingestion mode; absent from Web versions without guardrails.
    #[serde(default)]
    guardrails: Vec<crate::guardrails::Guardrail>,
    /// Checked on provider responses in every ingestion mode; absent from Web
    /// versions predating response guardrails.
    #[serde(default)]
    response_guardrails: Vec<crate::guardrails::Guardrail>,
    /// Checked on incoming inference requests; unrestricted when omitted by older Web versions.
    #[serde(default)]
    request_limits: RequestPolicyLimits,
    /// Present on version 2 responses: unified ordered routing steps for both
    /// direct (1 step, 1 target) and virtual model (`route:<slug>`) requests.
    #[serde(default)]
    steps: Option<Vec<RoutingStep>>,
    /// Present on version 2 responses for virtual model (`route:<slug>`) requests.
    #[serde(default)]
    virtual_model: Option<VirtualModelInfo>,
}

enum ResolvedTarget {
    Direct {
        connection: Box<ProviderConnection>,
        pricing: Option<ModelPricing>,
    },
    Virtual(Box<RoutingPlan>),
}

struct ResolutionResponse {
    target: ResolvedTarget,
    attribution: RequestAttribution,
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
    spend_limits: Vec<SpendLimit>,
    guardrails: Vec<crate::guardrails::Guardrail>,
    response_guardrails: Vec<crate::guardrails::Guardrail>,
    request_limits: RequestPolicyLimits,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum RoutingStrategy {
    Weighted,
}

#[derive(Deserialize)]
pub(crate) struct VirtualModelInfo {
    pub id: String,
    pub slug: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TargetHeaderConfig {
    #[serde(default)]
    pub set: BTreeMap<String, String>,
    #[serde(default)]
    pub remove: Vec<String>,
    #[serde(default)]
    pub forward: Vec<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct TargetRequestConfig {
    #[serde(default)]
    pub default_params: Option<serde_json::Map<String, serde_json::Value>>,
    #[serde(default)]
    pub override_params: Option<serde_json::Map<String, serde_json::Value>>,
    #[serde(default)]
    pub drop_params: Vec<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub ttft_timeout_ms: Option<u64>,
    #[serde(default)]
    pub retries: Option<u8>,
    #[serde(default)]
    pub fallback_status_codes: Option<Vec<u16>>,
    #[serde(default)]
    pub headers: Option<TargetHeaderConfig>,
}

impl TargetRequestConfig {
    pub(crate) fn has_param_edits(&self) -> bool {
        self.default_params
            .as_ref()
            .is_some_and(|map| !map.is_empty())
            || self
                .override_params
                .as_ref()
                .is_some_and(|map| !map.is_empty())
            || !self.drop_params.is_empty()
    }

    pub(crate) fn forwards_headers(&self) -> bool {
        self.headers
            .as_ref()
            .is_some_and(|headers| !headers.forward.is_empty())
    }
}

#[derive(Deserialize)]
pub(crate) struct RoutingTarget {
    pub connection: ProviderConnection,
    #[serde(default)]
    pub pricing: Option<ModelPricing>,
    pub weight: u32,
    #[serde(default)]
    pub request_config: Option<TargetRequestConfig>,
}

#[derive(Deserialize)]
pub(crate) struct RoutingStep {
    #[serde(deserialize_with = "string_enum")]
    pub strategy: RoutingStrategy,
    pub targets: Vec<RoutingTarget>,
}

pub(crate) struct NonEmptyRoutingStep {
    pub strategy: RoutingStrategy,
    first_target: RoutingTarget,
    other_targets: Vec<RoutingTarget>,
}

impl NonEmptyRoutingStep {
    fn len(&self) -> usize {
        1 + self.other_targets.len()
    }

    fn target(&self, index: usize) -> Option<&RoutingTarget> {
        if index == 0 {
            Some(&self.first_target)
        } else {
            self.other_targets.get(index - 1)
        }
    }

    fn weights(&self) -> Vec<u32> {
        std::iter::once(self.first_target.weight)
            .chain(self.other_targets.iter().map(|target| target.weight))
            .collect()
    }
}

pub(crate) struct RoutingPlan {
    pub virtual_model: VirtualModelInfo,
    first_step: NonEmptyRoutingStep,
    fallback_steps: Vec<RoutingStep>,
}

impl RoutingPlan {
    pub(crate) fn from_wire(
        virtual_model: VirtualModelInfo,
        steps: Vec<RoutingStep>,
    ) -> Option<Self> {
        let mut steps_iter = steps.into_iter();
        let first_step = steps_iter.next()?;
        let mut targets_iter = first_step.targets.into_iter();
        let first_target = targets_iter.next()?;
        Some(Self {
            virtual_model,
            first_step: NonEmptyRoutingStep {
                strategy: first_step.strategy,
                first_target,
                other_targets: targets_iter.collect(),
            },
            fallback_steps: steps_iter.collect(),
        })
    }

    pub(crate) fn primary_target(&self) -> &RoutingTarget {
        &self.first_step.first_target
    }

    pub(crate) fn step_count(&self) -> usize {
        1 + self.fallback_steps.len()
    }

    pub(crate) fn has_weighted_step(&self) -> bool {
        self.first_step.len() > 1
            || self
                .fallback_steps
                .iter()
                .any(|step| step.targets.len() > 1)
    }

    pub(crate) fn any_target_forwards_headers(&self) -> bool {
        self.first_step
            .first_target
            .request_config
            .as_ref()
            .is_some_and(TargetRequestConfig::forwards_headers)
            || self.first_step.other_targets.iter().any(|target| {
                target
                    .request_config
                    .as_ref()
                    .is_some_and(TargetRequestConfig::forwards_headers)
            })
            || self.fallback_steps.iter().any(|step| {
                step.targets.iter().any(|target| {
                    target
                        .request_config
                        .as_ref()
                        .is_some_and(TargetRequestConfig::forwards_headers)
                })
            })
    }

    pub(crate) fn has_non_empty_step_from(&self, step_index: usize) -> bool {
        if step_index == 0 {
            return true;
        }
        self.fallback_steps
            .get(step_index - 1..)
            .is_some_and(|rest| rest.iter().any(|step| !step.targets.is_empty()))
    }

    pub(crate) fn step_strategy_and_weights(
        &self,
        step_index: usize,
    ) -> Option<(RoutingStrategy, Vec<u32>)> {
        if step_index == 0 {
            return Some((self.first_step.strategy, self.first_step.weights()));
        }
        let step = self.fallback_steps.get(step_index - 1)?;
        Some((
            step.strategy,
            step.targets.iter().map(|target| target.weight).collect(),
        ))
    }

    pub(crate) fn target(&self, step_index: usize, target_index: usize) -> Option<&RoutingTarget> {
        if step_index == 0 {
            self.first_step.target(target_index)
        } else {
            self.fallback_steps
                .get(step_index - 1)?
                .targets
                .get(target_index)
        }
    }
}

fn default_true() -> bool {
    true
}

/// Ordered reasoning effort levels enforced by model access policies.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum ReasoningLevel {
    None,
    Minimal,
    Low,
    Medium,
    High,
    Xhigh,
    Max,
}

impl ReasoningLevel {
    pub(crate) fn parse(value: &str) -> Option<Self> {
        if value.eq_ignore_ascii_case("none") {
            Some(Self::None)
        } else if value.eq_ignore_ascii_case("minimal") {
            Some(Self::Minimal)
        } else if value.eq_ignore_ascii_case("low") {
            Some(Self::Low)
        } else if value.eq_ignore_ascii_case("medium") {
            Some(Self::Medium)
        } else if value.eq_ignore_ascii_case("high") {
            Some(Self::High)
        } else if value.eq_ignore_ascii_case("xhigh") {
            Some(Self::Xhigh)
        } else if value.eq_ignore_ascii_case("max") {
            Some(Self::Max)
        } else {
            None
        }
    }
}

/// Cap deserialized from `/resolve`. Unknown future strings fail closed on
/// explicit reasoning requests instead of failing resolution for every request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ReasoningLevelCap {
    Known(ReasoningLevel),
    Unknown,
}

/// Request-parameter limits merged across the caller's matching model access policies.
/// Unknown fields are ignored so newer Web versions can evolve `request_limits`
/// without breaking older gateways during rolling deploys.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub(crate) struct RequestPolicyLimits {
    #[serde(default = "default_true")]
    pub allow_fast_mode: bool,
    #[serde(default, deserialize_with = "option_reasoning_level_cap")]
    pub max_reasoning_level: Option<ReasoningLevelCap>,
}

impl Default for RequestPolicyLimits {
    fn default() -> Self {
        Self {
            allow_fast_mode: true,
            max_reasoning_level: None,
        }
    }
}

fn default_alert_thresholds() -> Vec<u8> {
    vec![100]
}

/// A cap on what a scope spends per UTC calendar window.
#[derive(Clone, Debug, Deserialize)]
pub(crate) struct SpendLimit {
    pub id: String,
    #[serde(deserialize_with = "string_enum")]
    pub scope: crate::spend::SpendLimitScope,
    #[serde(deserialize_with = "string_enum")]
    pub interval: crate::spend::SpendLimitInterval,
    pub limit_usd: f64,
    /// When the gateway started counting, in Unix milliseconds. Part of the
    /// counter key, so a new counting start begins a new counter.
    pub counting_started_at: i64,
    /// Unix milliseconds. Set on a default limit whose key or user is younger than it;
    /// no spend counts against the limit before then.
    #[serde(default)]
    pub active_since: Option<i64>,
    /// Usage percentages (e.g. 85, 95, 100) that trigger an email alert.
    /// Defaults to `[100]` for Web versions that predate warning thresholds.
    #[serde(default = "default_alert_thresholds")]
    pub alert_thresholds: Vec<u8>,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct ModelPricing {
    pub model_id: String,
    pub tiers: Vec<crate::spend::PricingTierWithPrices>,
}

/// A validated v1 execution. Construction is restricted to successful resolution.
pub struct ResolvedRequestContext(ResolutionResponse);

fn non_blank(value: Option<&str>) -> Option<&str> {
    value.filter(|value| !value.trim().is_empty())
}

// Web enums are JSON strings. Serde's externally tagged enums also accept objects.
pub(crate) fn string_enum<'de, D: Deserializer<'de>, T: DeserializeOwned>(
    deserializer: D,
) -> Result<T, D::Error> {
    T::deserialize(String::deserialize(deserializer)?.into_deserializer())
}

fn option_reasoning_level_cap<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<ReasoningLevelCap>, D::Error> {
    let Some(value) = Option::<String>::deserialize(deserializer)? else {
        return Ok(None);
    };
    Ok(Some(ReasoningLevel::parse(&value).map_or(
        ReasoningLevelCap::Unknown,
        ReasoningLevelCap::Known,
    )))
}

impl ResolvedRequestContext {
    pub fn connection(&self) -> &ProviderConnection {
        match &self.0.target {
            ResolvedTarget::Direct { connection, .. } => connection,
            ResolvedTarget::Virtual(plan) => &plan.primary_target().connection,
        }
    }
    pub fn attribution(&self) -> &RequestAttribution {
        &self.0.attribution
    }
    pub fn ingestion_mode(&self) -> IngestionMode {
        self.0.ingestion_mode
    }
    pub fn ingestion(&self) -> Option<&IngestionGrant> {
        self.0.ingestion.as_ref()
    }
    pub(crate) fn spend_limits(&self) -> &[SpendLimit] {
        &self.0.spend_limits
    }
    pub(crate) fn pricing(&self) -> Option<&ModelPricing> {
        match &self.0.target {
            ResolvedTarget::Direct { pricing, .. } => pricing.as_ref(),
            ResolvedTarget::Virtual(plan) => plan.primary_target().pricing.as_ref(),
        }
    }
    pub(crate) fn guardrails(&self) -> &[crate::guardrails::Guardrail] {
        &self.0.guardrails
    }
    pub(crate) fn response_guardrails(&self) -> &[crate::guardrails::Guardrail] {
        &self.0.response_guardrails
    }
    pub(crate) fn request_limits(&self) -> RequestPolicyLimits {
        self.0.request_limits
    }
    pub(crate) fn routing_plan(&self) -> Option<&RoutingPlan> {
        match &self.0.target {
            ResolvedTarget::Direct { .. } => None,
            ResolvedTarget::Virtual(plan) => Some(plan),
        }
    }
    pub(crate) fn routing_target(
        &self,
        step_index: usize,
        target_index: usize,
    ) -> Option<&RoutingTarget> {
        self.routing_plan()?.target(step_index, target_index)
    }
    pub(crate) fn has_active_guardrails(&self) -> bool {
        self.0
            .guardrails
            .iter()
            .chain(&self.0.response_guardrails)
            .any(crate::guardrails::Guardrail::is_active)
    }
    /// The project and grant telemetry is delivered with. Resolution guarantees both
    /// in every mode but [`IngestionMode::None`], which never delivers.
    pub fn delivery_target(&self) -> Option<(&ProjectId, &IngestionGrant)> {
        if self.0.ingestion_mode == IngestionMode::None {
            return None;
        }
        Some((
            self.0.attribution.project_id.as_ref()?,
            self.0.ingestion.as_ref()?,
        ))
    }
}

impl fmt::Debug for ResolvedRequestContext {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ResolvedRequestContext")
            .finish_non_exhaustive()
    }
}

#[derive(Deserialize)]
struct IngestionClaims {
    organization_id: OrganizationId,
    project_id: ProjectId,
}

fn ingestion_claims_match(token: &str, attribution: &RequestAttribution) -> bool {
    let mut segments = token.split('.');
    let (Some(_header), Some(payload), Some(_signature), None) = (
        segments.next(),
        segments.next(),
        segments.next(),
        segments.next(),
    ) else {
        return false;
    };
    URL_SAFE_NO_PAD
        .decode(payload)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<IngestionClaims>(&bytes).ok())
        .is_some_and(|claims| {
            claims.organization_id == attribution.organization_id
                && Some(&claims.project_id) == attribution.project_id.as_ref()
        })
}

/// A grant must be valid and bound to the attributed tenant whenever it is sent;
/// only [`IngestionMode::None`] may omit it.
fn valid_ingestion(
    ingestion: Option<&IngestionGrant>,
    ingestion_mode: IngestionMode,
    attribution: &RequestAttribution,
    now: u64,
) -> bool {
    match ingestion {
        None => ingestion_mode == IngestionMode::None,
        Some(grant) => {
            let token = grant.access_token.expose_secret();
            valid_token(token)
                && ingestion_claims_match(token, attribution)
                && grant.expires_at > now
        }
    }
}

fn valid_connection_credential(connection: &ProviderConnection) -> bool {
    match connection.credential() {
        ProviderCredential::Bearer(token) | ProviderCredential::XApiKey(token) => {
            valid_token(token)
        }
        ProviderCredential::AwsSigV4(sigv4) => {
            sigv4.is_valid()
                && bedrock::runtime_region(connection.api_format, &connection.base_url)
                    == Some(sigv4.region())
        }
    }
}

fn valid_params_map(map: &serde_json::Map<String, serde_json::Value>) -> bool {
    if map.len() > MAX_TARGET_PARAMS {
        return false;
    }
    for key in map.keys() {
        let trimmed = key.trim();
        if trimmed.is_empty()
            || trimmed != key
            || key.len() > MAX_TARGET_PARAM_KEY_BYTES
            || RESERVED_PARAM_KEYS.contains(&key.as_str())
        {
            return false;
        }
    }
    serde_json::to_vec(map).is_ok_and(|bytes| bytes.len() <= MAX_TARGET_PARAM_JSON_BYTES)
}

fn valid_drop_param_path(path: &str) -> bool {
    if path.is_empty() || path.len() > MAX_TARGET_DROP_PARAM_BYTES || path.trim() != path {
        return false;
    }
    let mut segments = path.split('.');
    let Some(first) = segments.next() else {
        return false;
    };
    let root = first.strip_suffix("[*]").unwrap_or(first);
    if RESERVED_PARAM_KEYS.contains(&root) {
        return false;
    }
    std::iter::once(first).chain(segments).all(|segment| {
        let base = segment.strip_suffix("[*]").unwrap_or(segment);
        !base.is_empty()
            && !base
                .bytes()
                .any(|b| b.is_ascii_whitespace() || b == b'[' || b == b']' || b == b'.')
    })
}

fn valid_unique_header_names<'a>(names: impl Iterator<Item = &'a str>) -> bool {
    let mut seen = std::collections::BTreeSet::new();
    for name in names {
        if !valid_virtual_model_header_name(name) {
            return false;
        }
        if !seen.insert(name.to_ascii_lowercase()) {
            return false;
        }
    }
    true
}

fn valid_target_header_config(headers: &TargetHeaderConfig) -> bool {
    if headers.set.len() > MAX_TARGET_HEADERS
        || headers.remove.len() > MAX_TARGET_HEADERS
        || headers.forward.len() > MAX_TARGET_HEADERS
    {
        return false;
    }
    if !valid_unique_header_names(headers.set.keys().map(String::as_str))
        || !headers
            .set
            .values()
            .all(|value| valid_virtual_model_header_value(value))
    {
        return false;
    }
    valid_unique_header_names(headers.remove.iter().map(String::as_str))
        && valid_unique_header_names(headers.forward.iter().map(String::as_str))
}

fn valid_target_request_config(config: &TargetRequestConfig) -> bool {
    if let Some(default_params) = &config.default_params
        && !valid_params_map(default_params)
    {
        return false;
    }
    if let Some(override_params) = &config.override_params
        && !valid_params_map(override_params)
    {
        return false;
    }
    if config.drop_params.len() > MAX_TARGET_DROP_PARAMS
        || !config
            .drop_params
            .iter()
            .all(|path| valid_drop_param_path(path))
    {
        return false;
    }
    if let Some(timeout_ms) = config.timeout_ms
        && !(MIN_TARGET_TIMEOUT_MS..=MAX_TARGET_TIMEOUT_MS).contains(&timeout_ms)
    {
        return false;
    }
    if let Some(ttft_timeout_ms) = config.ttft_timeout_ms
        && !(MIN_TARGET_TIMEOUT_MS..=MAX_TARGET_TTFT_TIMEOUT_MS).contains(&ttft_timeout_ms)
    {
        return false;
    }
    if let (Some(timeout_ms), Some(ttft_timeout_ms)) = (config.timeout_ms, config.ttft_timeout_ms)
        && ttft_timeout_ms > timeout_ms
    {
        return false;
    }
    if let Some(retries) = config.retries
        && retries > MAX_TARGET_RETRIES
    {
        return false;
    }
    if let Some(codes) = &config.fallback_status_codes
        && (codes.is_empty()
            || codes.len() > MAX_FALLBACK_STATUS_CODES
            || !codes.iter().all(|code| (400..=599).contains(code)))
    {
        return false;
    }
    if let Some(headers) = &config.headers
        && !valid_target_header_config(headers)
    {
        return false;
    }
    true
}

fn valid_provider_connection(connection: &ProviderConnection, expected_format: ApiFormat) -> bool {
    let provider = connection.provider;
    connection.api_format == expected_format
        && provider.supports(connection.api_format)
        && provider.allows_base_url(connection.api_format, &connection.base_url)
        && provider.accepts(connection.api_format, connection.credential())
        && valid_connection_credential(connection)
        && connection
            .extra_headers()
            .all(|(name, value)| valid_extra_header(name, value))
        && !connection.id.trim().is_empty()
        && !connection.provider_model.trim().is_empty()
}

pub(super) fn decode(
    bytes: &[u8],
    expected_format: ApiFormat,
    now: u64,
) -> Result<ResolvedRequestContext, ResolutionError> {
    let wire: WireResolutionResponse =
        serde_json::from_slice(bytes).map_err(|_| ResolutionError::InvalidResponse)?;
    let target = match wire.version {
        1 => {
            let connection = wire.connection.ok_or(ResolutionError::InvalidResponse)?;
            if !valid_provider_connection(&connection, expected_format) {
                return Err(ResolutionError::InvalidResponse);
            }
            ResolvedTarget::Direct {
                connection: Box::new(connection),
                pricing: wire.pricing,
            }
        }
        2 | 3 => {
            let steps = wire.steps.ok_or(ResolutionError::InvalidResponse)?;
            let primary = steps
                .first()
                .and_then(|step| step.targets.first())
                .ok_or(ResolutionError::InvalidResponse)?;
            if !valid_provider_connection(&primary.connection, expected_format) {
                return Err(ResolutionError::InvalidResponse);
            }
            for step in &steps {
                for target in &step.targets {
                    if let Some(request_config) = &target.request_config
                        && (wire.version < 3 || !valid_target_request_config(request_config))
                    {
                        return Err(ResolutionError::InvalidResponse);
                    }
                }
            }
            // Keep the primary-only hard failure so a misconfigured fallback
            // connection never breaks requests while the primary is healthy.
            let steps: Vec<RoutingStep> = steps
                .into_iter()
                .filter_map(|mut step| {
                    step.targets.retain(|target| {
                        valid_provider_connection(&target.connection, expected_format)
                    });
                    (!step.targets.is_empty()).then_some(step)
                })
                .collect();
            if let Some(virtual_model) = wire.virtual_model {
                let plan = RoutingPlan::from_wire(virtual_model, steps)
                    .ok_or(ResolutionError::InvalidResponse)?;
                ResolvedTarget::Virtual(Box::new(plan))
            } else {
                let first_step = steps
                    .into_iter()
                    .next()
                    .ok_or(ResolutionError::InvalidResponse)?;
                let primary = first_step
                    .targets
                    .into_iter()
                    .next()
                    .ok_or(ResolutionError::InvalidResponse)?;
                ResolvedTarget::Direct {
                    connection: Box::new(primary.connection),
                    pricing: primary.pricing,
                }
            }
        }
        _ => return Err(ResolutionError::InvalidResponse),
    };
    let attribution = &wire.attribution;
    if !valid_ingestion(
        wire.ingestion.as_ref(),
        wire.ingestion_mode,
        attribution,
        now,
    ) || !wire
        .guardrails
        .iter()
        .chain(&wire.response_guardrails)
        .all(crate::guardrails::Guardrail::is_valid_from_resolve)
        || [
            attribution.organization_id.as_str(),
            attribution.key_id.as_str(),
            attribution.provider_connection_id.as_str(),
        ]
        .into_iter()
        .chain(attribution.project_id.as_ref().map(ProjectId::as_str))
        .chain(attribution.user_id.as_deref())
        .any(|value| value.trim().is_empty())
    {
        return Err(ResolutionError::InvalidResponse);
    }
    Ok(ResolvedRequestContext(ResolutionResponse {
        target,
        attribution: wire.attribution,
        ingestion_mode: wire.ingestion_mode,
        ingestion: wire.ingestion,
        spend_limits: wire.spend_limits,
        guardrails: wire.guardrails,
        response_guardrails: wire.response_guardrails,
        request_limits: wire.request_limits,
    }))
}
