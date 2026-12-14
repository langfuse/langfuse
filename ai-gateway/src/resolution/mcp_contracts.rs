use axum::http::{HeaderName, HeaderValue};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;

use super::{
    ResolutionError,
    contracts::{
        GatewayAttribution, IngestionGrant, IngestionMode, ProjectId, string_enum,
        valid_ingestion_for_tenant,
    },
};

const RESERVED_MCP_AUTH_HEADERS: &[&str] = &[
    "accept",
    "accept-encoding",
    "baggage",
    "connection",
    "content-length",
    "content-type",
    "host",
    "keep-alive",
    "mcp-method",
    "mcp-name",
    "mcp-protocol-version",
    "mcp-session-id",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te", // codespell:ignore
    "traceparent",
    "tracestate",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum McpCapability {
    Tools,
    Prompts,
    Resources,
}

impl McpCapability {
    pub(crate) const ALL: [Self; 3] = [Self::Tools, Self::Prompts, Self::Resources];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Tools => "tools",
            Self::Prompts => "prompts",
            Self::Resources => "resources",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum McpAuthType {
    None,
    ApiKeyShared,
    ApiKeyUser,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum McpCredentialStatus {
    #[default]
    Ready,
    MissingUserCredential,
    MissingUserIdentity,
    MissingSharedCredential,
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpAuthHeader {
    name: String,
    value: SecretString,
}

impl McpAuthHeader {
    pub(crate) fn is_valid(&self) -> bool {
        self.to_header_pair().is_some()
    }

    pub(crate) fn to_header_pair(&self) -> Option<(HeaderName, HeaderValue)> {
        let name = HeaderName::from_bytes(self.name.as_bytes()).ok()?;
        let lower = name.as_str();
        if RESERVED_MCP_AUTH_HEADERS.contains(&lower)
            || lower.starts_with("proxy-")
            || lower.starts_with("mcp-param-")
            || lower.starts_with("langfuse-")
        {
            return None;
        }
        let secret = self.value.expose_secret();
        if secret.trim().is_empty() {
            return None;
        }
        let mut value = HeaderValue::from_str(secret).ok()?;
        value.set_sensitive(true);
        Some((name, value))
    }
}

#[derive(Clone, Deserialize)]
pub(crate) struct McpServerTarget {
    id: String,
    name: String,
    url: String,
    #[serde(deserialize_with = "string_enum")]
    auth_type: McpAuthType,
    #[serde(default)]
    credential_status: McpCredentialStatus,
    #[serde(default)]
    auth_header: Option<McpAuthHeader>,
    #[serde(default)]
    setup_url: Option<String>,
    #[serde(default)]
    disabled_capabilities: Vec<McpCapability>,
}

impl McpServerTarget {
    pub(crate) fn id(&self) -> &str {
        &self.id
    }

    pub(crate) fn name(&self) -> &str {
        &self.name
    }

    pub(crate) fn url(&self) -> &str {
        &self.url
    }

    pub(crate) fn auth_type(&self) -> McpAuthType {
        self.auth_type
    }

    pub(crate) fn credential_status(&self) -> McpCredentialStatus {
        self.credential_status
    }

    pub(crate) fn auth_header(&self) -> Option<&McpAuthHeader> {
        self.auth_header.as_ref()
    }

    pub(crate) fn setup_url(&self) -> Option<&str> {
        self.setup_url.as_deref()
    }

    pub(crate) fn is_disabled(&self, capability: McpCapability) -> bool {
        self.disabled_capabilities.contains(&capability)
    }

    pub(crate) fn has_disabled_capabilities(&self) -> bool {
        !self.disabled_capabilities.is_empty()
    }
}

#[derive(Deserialize)]
struct WireMcpResolutionResponse {
    version: u8,
    server: McpServerTarget,
    attribution: GatewayAttribution,
    #[serde(deserialize_with = "string_enum")]
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
}

pub(crate) struct McpResolvedContext {
    server: McpServerTarget,
    attribution: GatewayAttribution,
    ingestion_mode: IngestionMode,
    ingestion: Option<IngestionGrant>,
}

impl McpResolvedContext {
    pub(crate) fn server(&self) -> &McpServerTarget {
        &self.server
    }

    pub(crate) fn attribution(&self) -> &GatewayAttribution {
        &self.attribution
    }

    pub(crate) fn ingestion_mode(&self) -> IngestionMode {
        self.ingestion_mode
    }

    pub(crate) fn delivery_target(&self) -> Option<(&ProjectId, &IngestionGrant)> {
        if self.ingestion_mode == IngestionMode::None {
            return None;
        }
        Some((self.attribution.project_id()?, self.ingestion.as_ref()?))
    }
}

fn valid_mcp_server_url(raw_url: &str) -> bool {
    url::Url::parse(raw_url).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.host().is_some()
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
    })
}

fn valid_server_credentials(server: &McpServerTarget) -> bool {
    if server
        .setup_url
        .as_deref()
        .is_some_and(|url| !valid_mcp_server_url(url))
    {
        return false;
    }
    match server.auth_type {
        McpAuthType::None => {
            server.credential_status == McpCredentialStatus::Ready && server.auth_header.is_none()
        }
        McpAuthType::ApiKeyShared | McpAuthType::ApiKeyUser => match server.credential_status {
            McpCredentialStatus::Ready => server
                .auth_header
                .as_ref()
                .is_some_and(McpAuthHeader::is_valid),
            McpCredentialStatus::MissingUserCredential
            | McpCredentialStatus::MissingUserIdentity
            | McpCredentialStatus::MissingSharedCredential => server.auth_header.is_none(),
        },
    }
}

pub(super) fn decode_mcp(bytes: &[u8], now: u64) -> Result<McpResolvedContext, ResolutionError> {
    let wire: WireMcpResolutionResponse =
        serde_json::from_slice(bytes).map_err(|_| ResolutionError::InvalidResponse)?;
    if wire.version != 1
        || wire.server.id.trim().is_empty()
        || wire.server.name.trim().is_empty()
        || !valid_mcp_server_url(&wire.server.url)
        || !valid_server_credentials(&wire.server)
        || !wire.attribution.has_valid_identifiers()
        || !valid_ingestion_for_tenant(
            wire.ingestion.as_ref(),
            wire.ingestion_mode,
            wire.attribution.organization_id(),
            wire.attribution.project_id(),
            now,
        )
    {
        return Err(ResolutionError::InvalidResponse);
    }
    Ok(McpResolvedContext {
        server: wire.server,
        attribution: wire.attribution,
        ingestion_mode: wire.ingestion_mode,
        ingestion: wire.ingestion,
    })
}
